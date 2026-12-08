'use strict';
// Save PS5 SMSM — "Add a ready-made save".
// The user drops a whole modded save (folder or ZIP, decrypted or encrypted,
// from any account). We pick the save files out of it, take the region file
// (keystone) and account ID from the user's own copy of the same game, encrypt
// every save one at a time, and put the results into the user's Local PC save
// folder (backing up anything we replace) so it is ready to upload.
const fs = require('node:fs/promises');
const path = require('node:path');
const { inspectExternalWorkspace } = require('./external_save.cjs');

// fs.mkdir({ recursive }) spins forever on Windows when Defender's "Controlled folder access"
// blocks the folder (it answers ENOENT); make each level by hand and say what is wrong.
async function makeFolder(dir) {
  const missing = [];
  let at = path.resolve(dir);
  for (;;) {
    try { if ((await fs.stat(at)).isDirectory()) break; } catch {}
    missing.unshift(at);
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  for (const folder of missing) {
    try { await fs.mkdir(folder); } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw new Error('ويندوز منع البرنامج يكتب في مجلد المستندات (حماية المجلدات في Windows Security). '
        + 'افتح Windows Security ← الحماية من الفيروسات ← الحماية من برامج الفدية ← السماح لتطبيق، وأضف GarlicTransfer.exe.');
    }
  }
}


const TITLE = /^PPSA\d{5}$/i;
const ENCRYPTED = /^sdimg_[^\\/:*?"<>|\x00-\x1f]+$/i;
const MEMORY = 'sdimg_sce_sdmemory';
const MAX_DEPTH = 8;

async function exists(file) {
  try { await fs.lstat(file); return true; } catch { return false; }
}

// Function = Find save pieces in the dropped package
async function collectPieces(root, { extractZip, signal }, depth = 0, found = { decrypted: [], encrypted: [], titles: new Set() }) {
  signal?.throwIfAborted();
  if (depth > MAX_DEPTH) return found;
  const title = path.basename(root).match(/PPSA\d{5}/i);
  if (title) found.titles.add(title[0].toUpperCase());
  if (await exists(path.join(root, 'sce_sys', 'param.sfo')) && await exists(path.join(root, 'chives.json'))) {
    found.decrypted.push(root);
    return found;
  }
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    signal?.throwIfAborted();
    const full = path.join(root, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === '__MACOSX' || entry.name.startsWith('.')) continue;
      await collectPieces(full, { extractZip, signal }, depth + 1, found);
    } else if (entry.isFile()) {
      const match = entry.name.match(/PPSA\d{5}/i);
      if (match) found.titles.add(match[0].toUpperCase());
      if (/\.zip$/i.test(entry.name) && depth < 3) {
        const inner = path.join(root, `${entry.name}.parts`);
        await extractZip(full, inner);
        await collectPieces(inner, { extractZip, signal }, depth + 1, found);
      } else if (ENCRYPTED.test(entry.name) && !path.extname(entry.name)) {
        const stat = await fs.stat(full);
        if (stat.size > 0) found.encrypted.push({ name: entry.name, file: full });
      }
    }
  }
  return found;
}

// Function = Tidy chives.json made by other save tools
// Some tools write folder entries like "sce_sys/" in the ownership list, which
// the encrypter refuses. This only touches our private copy.
async function tidyChives(root) {
  const file = path.join(root, 'chives.json');
  let metadata;
  try { metadata = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return; }
  if (!Array.isArray(metadata?.ownership)) return;
  const seen = new Set();
  const ownership = [];
  for (const entry of metadata.ownership) {
    const clean = typeof entry?.path === 'string' ? entry.path.split('\\').join('/').replace(/^\/+|\/+$/g, '') : '';
    if (!clean || seen.has(clean) || clean.split('/').some(part => !part || part === '.' || part === '..')) continue;
    seen.add(clean);
    ownership.push({ ...entry, path: clean });
  }
  if (ownership.length === metadata.ownership.length && ownership.every((entry, index) => entry.path === metadata.ownership[index].path)) return;
  metadata.ownership = ownership;
  await fs.writeFile(file, JSON.stringify(metadata, null, 2));
}

// Function = Read the encrypted name and game of a decrypted save
async function describeDecrypted(root, signal) {
  await tidyChives(root);
  const inspected = await inspectExternalWorkspace(root, signal);
  if (inspected.saves.length !== 1) throw new Error('كل تخزينة لازم تكون في مجلد لحالها.');
  const save = inspected.saves[0];
  return { name: save.encryptedName, root: save.root, titleId: String(save.titleId || '').toUpperCase() };
}

function sameName(a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }

// Function = Split a save slot name (sdimg_SAVEDATASARC0003 -> family + progress file name)
// The current-save file (sce_sdmemory) is not a slot.
const SLOT = /^(sdimg_.*?)(\d{2,})$/i;
function slotParts(name) {
  const text = String(name || '');
  const match = text.match(SLOT);
  if (!match || text.toLowerCase() === MEMORY) return null;
  return { prefix: match[1].toLowerCase(), inner: text.replace(/^sdimg_(?:SAVEDATA)?/i, '') };
}

// Function = The user's slots that are the same kind as a slot in the package but not in it
function extraSlots(items, files) {
  const prefixes = new Set(items.map(item => slotParts(item.name)?.prefix).filter(Boolean));
  const taken = new Set(items.map(item => item.name.toLowerCase()));
  return files
    .filter(file => !taken.has(file.file.toLowerCase()) && prefixes.has(slotParts(file.file)?.prefix))
    .sort((a, b) => a.file.localeCompare(b.file));
}

// Function = Find the progress file inside an opened slot
// GTA VI keeps it as <slot>/SARC0003; otherwise use the only file that is not save metadata.
async function progressFile(root, name) {
  const parts = slotParts(name);
  if (parts) {
    const named = path.join(root, parts.inner);
    try { if ((await fs.stat(named)).isFile()) return named; } catch {}
  }
  const entries = (await fs.readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isFile() && !/^chives\./i.test(entry.name));
  return entries.length === 1 ? path.join(root, entries[0].name) : null;
}

// Function = Short Arabic text for a GarlicSaves job status
function serverStatus(message) {
  const text = String(message || '');
  const queued = text.match(/queued at position (\d+) of (\d+)/i);
  if (queued) return `تنتظر دورها في سيرفر garlicsaves (${queued[1]} من ${queued[2]})`;
  if (/^(?:decrypt|encrypt|resign): queued/i.test(text)) return 'تنتظر دورها في سيرفر garlicsaves';
  if (/^(?:decrypt|encrypt|resign): running/i.test(text)) return 'السيرفر يشتغل عليها';
  if (/^Uploading/i.test(text)) return 'أرفعها للسيرفر';
  if (/^Downloading the result/i.test(text)) return 'أنزّل النتيجة';
  return '';
}

// Function = Build the plan shown to the user before starting
async function buildPlan(workRoot, inventory, { extractZip, signal }) {
  const found = await collectPieces(workRoot, { extractZip, signal });
  const items = new Map();
  const warnings = [];
  const titles = new Set(found.titles);
  for (const root of found.decrypted) {
    const item = await describeDecrypted(root, signal);
    if (item.titleId) titles.add(item.titleId);
    const key = item.name.toLowerCase();
    if (items.has(key)) throw new Error(`فيه نسختين من نفس التخزينة (${item.name}). خل نسخة وحدة بس.`);
    items.set(key, { kind: 'decrypted', name: item.name, root: item.root });
  }
  for (const piece of found.encrypted) {
    const key = piece.name.toLowerCase();
    const existing = items.get(key);
    if (existing?.kind === 'decrypted') continue; // the open copy wins
    if (existing) throw new Error(`فيه نسختين من نفس التخزينة (${piece.name}). خل نسخة وحدة بس.`);
    items.set(key, { kind: 'encrypted', name: piece.name, file: piece.file });
  }
  if (!items.size) throw new Error('ما لقيت أي تخزينة داخل الملف. تأكد إنه ملف تخزينة بلايستيشن 5.');

  const entries = inventory.entries || [];
  let titleId = titles.size === 1 ? [...titles][0] : '';
  if (!titleId) {
    // Guess the game from the save names that the user already has.
    const names = [...items.values()].map(item => item.name.toLowerCase()).filter(name => name !== MEMORY);
    const matches = new Set(entries
      .filter(entry => entry.files.some(file => names.includes(file.file.toLowerCase())))
      .map(entry => entry.title.toUpperCase()));
    if (matches.size === 1) titleId = [...matches][0];
  }
  if (!TITLE.test(titleId)) {
    throw new Error(titles.size > 1
      ? 'الملف فيه تخزينات لأكثر من لعبة. أضف كل لعبة لحالها.'
      : 'ما عرفت هذي التخزينة لأي لعبة. نزّل تخزينتك الأصلية لنفس اللعبة من الجهاز أول.');
  }
  const targets = entries.filter(entry => sameName(entry.title, titleId));
  if (!targets.length) {
    throw new Error(`ما عندك تخزينة أصلية للعبة ${titleId} في الكمبيوتر. روح «نقل» ونزّل تخزينتك من الجهاز أول، بعدين ارجع هنا.`);
  }
  const ordered = [...items.values()].sort((a, b) =>
    (a.name.toLowerCase() === MEMORY) - (b.name.toLowerCase() === MEMORY) || a.name.localeCompare(b.name));
  const hasMemory = items.has(MEMORY);
  if (!hasMemory) {
    warnings.push('التخزينة ما فيها «ملف الحفظ الحالي» (sce_sdmemory). بعض الألعاب ما تقرأ التخزينة الجديدة بدونه، وتبقى على حفظك القديم.');
  }
  return { titleId, targets, items: ordered, hasMemory, warnings };
}

function summary(planId, plan, titleName) {
  const target = plan.targets[0];
  return {
    planId,
    titleId: plan.titleId,
    gameName: (typeof titleName === 'function' && titleName(plan.titleId)) || plan.titleId,
    targets: plan.targets.map(entry => ({ id: entry.id, owner: entry.owner })),
    hasMemory: plan.hasMemory,
    warnings: plan.warnings,
    // How many of the user's other slots platinum mode would also fill.
    extraSlots: extraSlots(plan.items, target.files).length,
    items: plan.items.map(item => ({
      name: item.name,
      kind: item.kind,
      replaces: target.files.some(file => sameName(file.file, item.name)),
    })),
  };
}

// Function = Find the save folder inside a decrypted result
async function decryptedRoot(workspace, signal) {
  const inspected = await inspectExternalWorkspace(workspace, signal);
  if (inspected.saves.length !== 1) throw new Error('نتيجة الفك فيها أكثر من تخزينة.');
  return inspected.saves[0];
}

// Function = PS4 save pairs in a folder (image + 96-byte sealed key)
// Export naming (<NAME> + <NAME>.bin) or the PS5's own (sdimg_<NAME> + <NAME>.bin).
const PS4_TITLE = /^CUSA\d{5}$/;
async function ps4Pairs(root, titleId, signal, depth = 0) {
  signal?.throwIfAborted();
  if (depth > 4) return [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  const pairs = [];
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory() && entry.name !== '__MACOSX' && !entry.name.startsWith('.')) {
      pairs.push(...await ps4Pairs(full, titleId, signal, depth + 1));
    }
  }
  const files = new Map(entries.filter(entry => entry.isFile()).map(entry => [entry.name.toLowerCase(), entry.name]));
  for (const [lower, name] of files) {
    if (!lower.endsWith('.bin')) continue;
    const stem = name.slice(0, -4);
    const image = files.get(stem.toLowerCase()) || files.get(`sdimg_${stem}`.toLowerCase());
    if (!image) continue;
    const key = path.join(root, name);
    if ((await fs.stat(key)).size !== 96) continue;
    pairs.push({ name: stem.replace(/^sdimg_/i, ''), image: path.join(root, image), key });
  }
  const seen = new Set();
  return pairs.filter(pair => !seen.has(pair.name.toLowerCase()) && seen.add(pair.name.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Function = A server error worth trying again (dropped connection / server busy)
function retryable(error) {
  return /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network|Unable to create output file|50[234]/i.test(String(error?.message || error));
}

// Function = Read the list of SMSM's own ready-made saves
function readCatalog() {
  try {
    const list = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'smsm_saves_catalog.json'), 'utf8'));
    return Array.isArray(list) ? list.filter(item => item && typeof item.id === 'string'
      && /^https:\/\/(?:raw\.githubusercontent\.com|github\.com)\/L1112233DDD\/save-ps5-smsm\//.test(item.url || '')
      && /^[0-9a-f]{64}$/.test(item.sha256 || '')) : [];
  } catch { return []; }
}

// Function = Where downloaded SMSM saves are kept (the app's own data folder)
function downloadsRoot() {
  try { return require('electron').app.getPath('userData'); } catch { return require('node:os').tmpdir(); }
}

function registerReadySave({ ipcMain, dialog, pcStore, temporaryStore, saveOperation, jobOptions, runSaveJob, zip, titleName }) {
  const plans = new Map();

  async function dropPlan(id) {
    const plan = plans.get(id);
    if (!plan) return;
    plans.delete(id);
    await temporaryStore.release(plan.tempId).catch(() => {});
  }

  ipcMain.handle('smsm:ready-choose', async (_event, kind) => {
    const result = await dialog.showOpenDialog(kind === 'folder'
      ? { title: 'اختر مجلد التخزينة الجاهزة', properties: ['openDirectory'] }
      : { title: 'اختر ملف التخزينة الجاهزة', properties: ['openFile'], filters: [{ name: 'ملف مضغوط', extensions: ['zip'] }, { name: 'كل الملفات', extensions: ['*'] }] });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('smsm:ready-plan', (event, source) => saveOperation(event, async signal => {
    if (!pcStore) throw new Error('اختر مجلد التخزينات في الكمبيوتر أول.');
    if (typeof source !== 'string' || !path.isAbsolute(source)) throw new Error('اختر ملف أو مجلد التخزينة.');
    for (const id of [...plans.keys()]) await dropPlan(id);
    const temp = await temporaryStore.create('smsm-ready-');
    try {
      const work = path.join(temp.directory, 'input');
      const stat = await fs.lstat(source);
      const extractZip = (file, destination) => zip(signal, 'extract', file, destination, '--portable');
      if (stat.isDirectory()) {
        await fs.cp(source, work, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
      } else if (stat.isFile() && /\.zip$/i.test(source)) {
        await extractZip(source, work);
      } else if (stat.isFile() && ENCRYPTED.test(path.basename(source))) {
        await fs.mkdir(work);
        await fs.copyFile(source, path.join(work, path.basename(source)));
      } else {
        throw new Error('اختر ملف مضغوط (ZIP) أو مجلد التخزينة.');
      }
      const inventory = await pcStore.inventory();
      const plan = await buildPlan(work, inventory, { extractZip, signal });
      plans.set(temp.id, { ...plan, tempId: temp.id, sender: event.sender });
      return summary(temp.id, plan, titleName);
    } catch (error) {
      await temporaryStore.release(temp.id).catch(() => {});
      throw error;
    }
  }));

  ipcMain.handle('smsm:ready-cancel', (_event, planId) => dropPlan(planId));

  // SMSM's own ready-made saves: a list shipped with the app, downloaded on demand.
  ipcMain.handle('smsm:ready-catalog', () => readCatalog().map(({ url, sha256, ...entry }) => entry));

  ipcMain.handle('smsm:ready-download', (event, id, proxyUrl = '') => saveOperation(event, async signal => {
    const entry = readCatalog().find(item => item.id === id);
    if (!entry) throw new Error('هذي التخزينة مو موجودة في قائمة سمسم.');
    const { download, sha256File } = require('./smsm_auto_update.cjs');
    const { fetchRemote } = require('./proxy.cjs');
    const folder = path.join(downloadsRoot(), 'smsm-saves');
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, `${entry.id}.zip`);
    // Reuse a copy that was already downloaded and still matches.
    const have = await exists(file) ? await sha256File(file).catch(error => `error ${error.message}`) : 'missing';
    if (have === entry.sha256) return file;
    // A copy shipped inside the app (resources/app/saves) works even before the save is online.
    const bundled = path.join(__dirname, '..', 'saves', decodeURIComponent(path.posix.basename(new URL(entry.url).pathname)));
    if (await exists(bundled) && await sha256File(bundled).catch(() => '') === entry.sha256) {
      await fs.copyFile(bundled, file).catch(() => {});
      return await sha256File(file).catch(() => '') === entry.sha256 ? file : bundled;
    }
    // Note why the saved copy was not used (smsm-errors.log, next to the saves).
    await fs.appendFile(path.join(downloadsRoot(), 'smsm-errors.log'),
      `${new Date().toISOString()} ready-download ${entry.id}: local copy ${have} (want ${entry.sha256}) file=${file}\n`).catch(() => {});
    const temp = `${file}.part`;
    const send = message => {
      if (event.sender.isDestroyed()) return;
      event.sender.send('save-editor:event', { type: 'smsm-progress', label: message.label, percent: message.percent });
    };
    send({ label: `أنزّل ${entry.name}…`, percent: 0 });
    await download(entry.url, temp, {
      fetchRemote: (url, options, proxy) => fetchRemote(url, { ...options, signal }, proxy), proxyUrl,
      onProgress: ({ percent }) => send({ label: `أنزّل ${entry.name}…`, percent }),
    });
    signal.throwIfAborted();
    if (await sha256File(temp) !== entry.sha256) {
      await fs.rm(temp, { force: true });
      throw new Error('الملف اللي نزل مو نفس تخزينة سمسم (البصمة غلط). جرّب مرة ثانية.');
    }
    await fs.rm(file, { force: true });
    await fs.rename(temp, file);
    return file;
  }));

  // PS4 ready-made save (CUSA): resign every file to the user's PSN account and put the
  // results in <profile>/Other Needed Data/SMSM-ready-ps4/<TITLE> as the PS5 keeps PS4
  // saves (sdimg_<NAME> + <NAME>.bin), ready for a folder upload. No original save needed.
  ipcMain.handle('smsm:ready-ps4', (event, options = {}) => saveOperation(event, async signal => {
    const { file, profile, accountId } = options;
    const titleId = String(options.titleId || '').toUpperCase();
    if (!PS4_TITLE.test(titleId)) throw new Error('هذي مو تخزينة بلايستيشن 4.');
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('ملف التخزينة مو موجود.');
    if (typeof profile !== 'string' || !path.isAbsolute(profile)) throw new Error('اختر البلايستيشن من جديد.');
    if (!/^[0-9a-f]{16}$/i.test(String(accountId || ''))) {
      throw new Error('ما عرفت رقم حساب هذا المستخدم. اختر «حدّث قائمة المستخدمين» وجرّب مرة ثانية.');
    }
    const say = (label, percent) => {
      if (event.sender.isDestroyed()) return;
      event.sender.send('save-editor:event', { type: 'smsm-progress', label, percent });
    };
    const temps = [];
    try {
      const temp = await temporaryStore.create('smsm-ps4-');
      temps.push(temp.id);
      const work = path.join(temp.directory, 'input');
      await zip(signal, 'extract', file, work, '--portable');
      const found = await ps4Pairs(work, titleId, signal);
      // GTA V's profile file (PGTA5, 75 MB: settings only, no story) hangs the server; the story slots are enough.
      const pairs = found.filter(pair => !/^(savedata)?pgta5$/i.test(pair.name));
      if (!pairs.length) throw new Error('ما لقيت ملفات تخزينة بلايستيشن 4 داخل الملف.');
      const destination = path.join(profile, 'Other Needed Data', 'SMSM-ready-ps4', titleId);
      await fs.rm(destination, { recursive: true, force: true });
      await makeFolder(destination);
      for (const [index, pair] of pairs.entries()) {
        signal.throwIfAborted();
        const step = `(${index + 1} من ${pairs.length}) ${pair.name}`;
        say(`${step}: أربطها بحسابك…`, Math.round((index / pairs.length) * 100));
        const result = await temporaryStore.create('smsm-ps4-out-');
        temps.push(result.id);
        const output = path.join(result.directory, 'result.zip');
        const sender = {
          isDestroyed: () => event.sender.isDestroyed(),
          send(channel, payload) {
            event.sender.send(channel, payload);
            const detail = channel === 'save-editor:event' && payload?.type === 'status' ? serverStatus(payload.message) : '';
            if (detail) say(`${step} — ${detail}`, Math.round((index / pairs.length) * 100));
          },
        };
        // GarlicSaves' PS4 "resign" fails on the server ("Unable to create output file"),
        // so open the save and encrypt it again to the user's account (same result).
        const ps4Job = extra => ({ ...jobOptions(event, {
          serverUrl: options.serverUrl, workerKey: options.workerKey, useRemoteOracle: true,
          proxyUrl: options.proxyUrl, platform: 'ps4',
        }, signal), sender, ...extra });
        // A dropped connection to the server ("fetch failed") is tried again, up to 3 times.
        for (let attempt = 1; ; attempt++) {
          try {
            const opened = await runSaveJob(ps4Job({ operation: 'decrypt', inputs: [pair.image, pair.key] }));
            temps.push(opened.temporaryId);
            const sfo = await findFile(opened.workspace, name => name.toLowerCase() === 'param.sfo');
            if (!sfo) throw new Error('نتيجة السيرفر غير متوقعة.');
            await runSaveJob(ps4Job({ operation: 'encrypt', workspace: path.dirname(path.dirname(sfo)),
              accountId: String(accountId).toLowerCase(), output }));
            break;
          } catch (error) {
            if (attempt >= 3 || signal.aborted || !retryable(error)) throw error;
            say(`${step}: الاتصال بالسيرفر انقطع، أعيد المحاولة (${attempt + 1} من 3)…`, Math.round((index / pairs.length) * 100));
            await new Promise(resolve => setTimeout(resolve, 3000 * attempt));
          }
        }
        const unpacked = path.join(result.directory, 'out');
        await zip(signal, 'extract', output, unpacked);
        const resigned = await ps4Pairs(unpacked, titleId, signal);
        if (resigned.length !== 1) throw new Error('نتيجة السيرفر غير متوقعة.');
        await fs.copyFile(resigned[0].image, path.join(destination, `sdimg_${pair.name}`));
        await fs.copyFile(resigned[0].key, path.join(destination, `${pair.name}.bin`));
      }
      say(`خلصت! ${pairs.length} ملف جاهز للرفع.`, 100);
      return { folder: destination, titleId, count: pairs.length };
    } finally {
      for (const id of temps) await temporaryStore.release(id).catch(() => {});
    }
  }));

  ipcMain.handle('smsm:ready-apply', (event, options = {}) => saveOperation(event, async signal => {
    const plan = plans.get(options.planId);
    if (!plan || plan.sender !== event.sender) throw new Error('اختر التخزينة الجاهزة من جديد.');
    const target = plan.targets.find(entry => entry.id === options.entryId) || plan.targets[0];
    // Platinum mode: the user's other save slots of the same kind also get the package's progress,
    // so whichever slot the game loads first is the new one.
    const extra = options.fillAllSlots ? extraSlots(plan.items, target.files) : [];
    // Progress: reading your own save = 1 step; each save = decrypt (if encrypted) + encrypt + store;
    // each extra slot = decrypt + encrypt + store.
    const totalSteps = 1 + plan.items.reduce((sum, item) => sum + (item.kind === 'encrypted' ? 3 : 2), 0) + extra.length * 3;
    let stepsDone = 0;
    let lastLabel = '';
    const percent = () => Math.min(100, Math.round((stepsDone / totalSteps) * 100));
    const say = (message, advance = 0) => {
      stepsDone += advance;
      lastLabel = message;
      if (event.sender.isDestroyed()) return;
      event.sender.send('save-editor:event', { type: 'status', message });
      event.sender.send('save-editor:event', { type: 'smsm-progress', label: message, percent: percent() });
    };
    // Show the GarlicSaves queue and job state under the current step, so a long wait
    // in the server queue does not look like the app is stuck.
    const sender = {
      isDestroyed: () => event.sender.isDestroyed(),
      send(channel, payload) {
        event.sender.send(channel, payload);
        const detail = channel === 'save-editor:event' && payload?.type === 'status' ? serverStatus(payload.message) : '';
        if (detail && lastLabel) {
          event.sender.send('save-editor:event', { type: 'smsm-progress', label: `${lastLabel} — ${detail}`, percent: percent() });
        }
      },
    };
    const job = extra => ({ ...jobOptions(event, {
      serverUrl: options.serverUrl, workerKey: options.workerKey, useRemoteOracle: options.useRemoteOracle,
      proxyUrl: options.proxyUrl, oracleHost: options.oracleHost, platform: 'ps5', ...extra,
    }, signal), sender });
    const temps = [];
    const temporary = async prefix => { const temp = await temporaryStore.create(prefix); temps.push(temp.id); return temp; };
    try {
      // 1) Read the region file and account ID from the user's own save.
      const total = plan.items.length;
      say(`(تجهيز) أقرأ ملف المنطقة وحسابك من تخزينتك الأصلية…`);
      const reference = target.files.find(file => plan.items.some(item => sameName(item.name, file.file) && item.name.toLowerCase() !== MEMORY))
        || [...target.files].sort((a, b) => a.size - b.size)[0];
      const own = await runSaveJob(job({ operation: 'decrypt', inputs: await pcStore.inputs(target.id, reference.file) }));
      temps.push(own.temporaryId);
      say('قريت ملف المنطقة وحسابك ✓', 1);
      const ownSave = await decryptedRoot(own.workspace, signal);
      const keystone = await fs.readFile(path.join(ownSave.root, 'sce_sys', 'keystone'));
      const ownAccountId = String(ownSave.accountId || '').toLowerCase();
      const chosen = String(options.accountId || '').trim().toLowerCase();
      const accountId = /^[0-9a-f]{16}$/.test(chosen) ? chosen : ownAccountId;
      if (!/^[0-9a-f]{16}$/i.test(accountId)) throw new Error('ما قدرت أقرأ رقم حسابك من تخزينتك الأصلية.');

      // Encrypt one opened save to the user's account and put it in the upload folder.
      const done = [];
      const store = async (root, name, step) => {
        say(`${step}: أشفّرها…`);
        const result = await temporary('smsm-ready-out-');
        const output = path.join(result.directory, 'result.zip');
        await runSaveJob(job({ operation: 'encrypt', workspace: root, output, accountId, batchSaveName: name }));
        say(`${step}: تشفّرت ✓`, 1);
        const images = path.join(result.directory, 'image');
        await zip(signal, 'extract', output, images);
        const files = (await fs.readdir(images, { withFileTypes: true })).filter(entry => entry.isFile());
        if (files.length !== 1) throw new Error('نتيجة التشفير غير متوقعة.');
        const image = path.join(images, files[0].name);
        const current = (await pcStore.inventory()).entries.find(entry => entry.id === target.id);
        const existing = current?.files.find(file => sameName(file.file, name));
        say(`${step}: أحطها في قائمة الرفع…`);
        if (existing) {
          const replaced = await pcStore.replace(target.id, existing.file, image);
          done.push({ name, replaced: true, backup: replaced.backup });
        } else {
          const { record } = await pcStore.selectedTitle(target.id);
          await fs.copyFile(image, path.join(record.folder, name), require('node:fs').constants.COPYFILE_EXCL);
          done.push({ name, replaced: false });
        }
        say(`${step}: صارت في قائمة الرفع ✓`, 1);
      };

      // 2) Encrypt every save one at a time.
      const allSteps = total + extra.length;
      const slotData = new Map(); // slot prefix -> progress file of the package
      for (const [index, item] of plan.items.entries()) {
        signal.throwIfAborted();
        const step = `(${index + 1} من ${allSteps}) ${item.name}`;
        let root = item.root;
        if (item.kind === 'encrypted') {
          say(`${step}: أفك تشفيرها…`);
          const opened = await runSaveJob(job({ operation: 'decrypt', inputs: [item.file] }));
          temps.push(opened.temporaryId);
          root = (await decryptedRoot(opened.workspace, signal)).root;
          say(`${step}: انفك تشفيرها ✓`, 1);
        }
        const slot = slotParts(item.name);
        if (extra.length && slot && !slotData.has(slot.prefix)) {
          const file = await progressFile(root, item.name);
          if (file) slotData.set(slot.prefix, await fs.readFile(file));
        }
        say(`${step}: أربطها بحسابك ومنطقتك…`);
        await fs.writeFile(path.join(root, 'sce_sys', 'keystone'), keystone);
        await store(root, item.name, step);
      }

      // 3) Platinum mode: copy the new progress into the user's other slots.
      const skipped = [];
      for (const [index, file] of extra.entries()) {
        signal.throwIfAborted();
        const step = `(${total + index + 1} من ${allSteps}) ${file.file}`;
        const data = slotData.get(slotParts(file.file).prefix);
        if (!data) { skipped.push(file.file); stepsDone += 3; continue; }
        say(`${step}: أفتح خانتك…`);
        const opened = await runSaveJob(job({ operation: 'decrypt', inputs: await pcStore.inputs(target.id, file.file) }));
        temps.push(opened.temporaryId);
        const root = (await decryptedRoot(opened.workspace, signal)).root;
        say(`${step}: انفتحت ✓`, 1);
        const own = await progressFile(root, file.file);
        if (!own) { skipped.push(file.file); stepsDone += 2; continue; }
        say(`${step}: أحط فيها التقدم الجديد…`);
        await fs.writeFile(own, data);
        await store(root, file.file, step);
      }
      say(`خلصت! ${done.length} تخزينة جاهزة للرفع.`);
      return { titleId: plan.titleId, entryId: target.id, owner: target.owner, accountId, ownAccountId, done, skipped };
    } finally {
      for (const id of temps) await temporaryStore.release(id).catch(() => {});
      await dropPlan(options.planId);
    }
  }));
  // ── Dying Light 2 weapon editor ──
  // Open: decrypt the user's DL2 save (PS5 image, or PS4 sdimg_ + .bin) and list the weapons in save_main_*.sav.
  // Apply: swap weapons (poc/smsm_dl2.py), encrypt back to the same account, and put the whole
  // game folder in <profile>/Other Needed Data/SMSM-edit/<TITLE>, ready for a folder upload.
  const edits = new Map();
  const dropEdit = async id => {
    const edit = edits.get(id);
    if (!edit) return;
    edits.delete(id);
    for (const temp of edit.temps) await temporaryStore.release(temp).catch(() => {});
  };
  // Dying Light (1) on PS4: every edition's title IDs. Its saves are save_coop_N.sav (one per slot).
  const DL1_TITLES = new Set(['CUSA00050', 'CUSA00078', 'CUSA01090', 'CUSA01466', 'CUSA01473', 'CUSA02010', 'CUSA03946',
    'CUSA03977', 'CUSA03991', 'CUSA04298', 'CUSA04610', 'CUSA18059']);
  // GTA V on PS4 (US, EU, JP). Its story saves are SGTA500NN, one per slot.
  const GTA5_TITLES = new Set(['CUSA00411', 'CUSA00419', 'CUSA00880']);
  const runDl2 = (options, args, signal, module = 'poc.smsm_dl2') => new Promise((resolve, reject) => {
    const child = require('node:child_process').spawn(options.python, ['-m', module, ...args],
      { cwd: options.workDir, env: { ...process.env, PYTHONPATH: options.resourceRoot }, windowsHide: true });
    let output = '';
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('close', code => {
      signal?.removeEventListener('abort', abort);
      let result = null;
      try { result = JSON.parse(output.trim().split('\n').pop()); } catch {}
      if (code === 0 && result && !result.error) resolve(result);
      else reject(new Error(result?.error || output.trim() || 'محرر التخزينة ما اشتغل.'));
    });
  });
  async function findFile(root, test, depth = 0) {
    if (depth > 6) return null;
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      const full = path.join(root, entry.name);
      if (entry.isFile() && test(entry.name)) return full;
      if (entry.isDirectory()) { const found = await findFile(full, test, depth + 1); if (found) return found; }
    }
    return null;
  }
  async function saveRootOf(file, top) {
    for (let folder = path.dirname(file); folder.startsWith(top); folder = path.dirname(folder)) {
      if (await exists(path.join(folder, 'sce_sys'))) return folder;
      if (folder === top) break;
    }
    return path.dirname(file);
  }

  ipcMain.handle('smsm:dl2-open', (event, options = {}) => saveOperation(event, async signal => {
    const { profile } = options;
    const user = String(options.userId || '').toLowerCase();
    const titleId = String(options.titleId || '').toUpperCase();
    if (typeof profile !== 'string' || !path.isAbsolute(profile)) throw new Error('اختر البلايستيشن من جديد.');
    if (!/^[0-9a-f]{8}$/.test(user) || !/^(PPSA|CUSA)\d{5}$/.test(titleId)) throw new Error('اختر المستخدم واللعبة من جديد.');
    const source = path.join(profile, 'Saves', user, titleId);
    if (!(await exists(source))) throw new Error('original save not downloaded');
    const ps4 = titleId.startsWith('CUSA');
    const say = label => { if (!event.sender.isDestroyed()) event.sender.send('save-editor:event', { type: 'smsm-progress', label }); };
    const temps = [];
    let keep = false;
    try {
      // Every save in the folder, biggest first (the progress file is the big one).
      const files = [];
      if (ps4) {
        for (const pair of await ps4Pairs(source, titleId, signal)) files.push({ name: pair.name, inputs: [pair.image, pair.key], size: (await fs.stat(pair.image)).size });
      } else {
        for (const entry of await fs.readdir(source, { withFileTypes: true })) {
          if (entry.isFile() && ENCRYPTED.test(entry.name)) files.push({ name: entry.name, inputs: [path.join(source, entry.name)], size: (await fs.stat(path.join(source, entry.name))).size });
        }
      }
      if (!files.length) throw new Error('original save not downloaded');
      if (GTA5_TITLES.has(titleId)) {
        // GTA V story: every save slot (SGTA500NN) is a game of its own. The profile file (PGTA5) is left alone.
        const slots = [];
        const games = files.filter(file => /SGTA5\d+$/i.test(file.name)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 20);
        for (const [index, file] of games.entries()) {
          signal.throwIfAborted();
          say(`أفتح خانة الحفظ ${index + 1} من ${games.length}…`);
          const opened = await runSaveJob({ ...jobOptions(event, {
            serverUrl: options.serverUrl, workerKey: options.workerKey, useRemoteOracle: options.useRemoteOracle,
            proxyUrl: options.proxyUrl, oracleHost: options.oracleHost, platform: 'ps4',
          }, signal), operation: 'decrypt', inputs: file.inputs });
          temps.push(opened.temporaryId);
          const sav = await findFile(opened.workspace, name => /^SGTA5\d+$/i.test(name));
          if (!sav) continue;
          const result = await runDl2(jobOptions(event, {}, signal), ['inspect', sav], signal, 'poc.smsm_gta5').catch(() => null);
          if (!result) continue;
          slots.push({ sav, root: await saveRootOf(sav, opened.workspace), file,
            info: { slot: slots.length, name: Number(/SGTA5(\d+)$/i.exec(file.name)?.[1] ?? slots.length) + 1, title: String(result.title || ''),
              money: result.money || {}, skills: result.skills || {}, people: result.people || {}, director: result.director || {}, properties: result.properties || null, collect: result.collect || null, completion: result.completion || null, spawn: result.spawn || null, garage: Array.isArray(result.garage) ? result.garage : [] } });
        }
        if (!slots.length) throw new Error('ما لقيت خانة حفظ قراند 5 (القصة) في تخزينتك.');
        const id = `gta5-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        edits.set(id, { sender: event.sender, temps, game: 'gta5', slots, ps4, source, titleId, user, profile });
        keep = true;
        return { editId: id, titleId, game: 'gta5', slots: slots.map(slot => slot.info) };
      }
      if (DL1_TITLES.has(titleId)) {
        // Every game slot (Coop0, Coop1…): open each, the player picks one.
        const slots = [];
        const coop = files.filter(file => /SaveCoop\d+$/i.test(file.name)).sort((a, b) => a.name.localeCompare(b.name));
        for (const [index, file] of coop.entries()) {
          signal.throwIfAborted();
          say(`أفتح خانة الحفظ ${index + 1} من ${coop.length}…`);
          const opened = await runSaveJob({ ...jobOptions(event, {
            serverUrl: options.serverUrl, workerKey: options.workerKey, useRemoteOracle: options.useRemoteOracle,
            proxyUrl: options.proxyUrl, oracleHost: options.oracleHost, platform: 'ps4',
          }, signal), operation: 'decrypt', inputs: file.inputs });
          temps.push(opened.temporaryId);
          const sav = await findFile(opened.workspace, name => /^save_coop_\d+\.sav$/i.test(name));
          if (!sav) continue;
          const result = await runDl2(jobOptions(event, {}, signal), ['inspect', sav], signal, 'poc.smsm_dl1').catch(() => null);
          if (!result) continue;
          slots.push({ sav, root: await saveRootOf(sav, opened.workspace), file,
            info: { slot: slots.length, name: Number(/(\d+)$/.exec(file.name)?.[1] ?? slots.length) + 1, items: result.items || [], trees: result.trees || {},
              weapons: Array.isArray(result.weapons) ? result.weapons : [], skills: Array.isArray(result.skills) ? result.skills : null,
              cash: Number.isInteger(result.cash) ? result.cash : null, ammo: Array.isArray(result.ammo) ? result.ammo : [], plans: Array.isArray(result.plans) ? result.plans : [], offer: result.offer && typeof result.offer === 'object' ? result.offer : null } });
        }
        if (!slots.length) throw new Error('ما لقيت خانة حفظ داينق لايت في تخزينتك.');
        const id = `dl1-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        edits.set(id, { sender: event.sender, temps, game: 'dl1', slots, ps4, source, titleId, user, profile });
        keep = true;
        return { editId: id, titleId, game: 'dl1', slots: slots.map(slot => slot.info) };
      }
      files.sort((a, b) => b.size - a.size);
      for (const [index, file] of files.entries()) {
        signal.throwIfAborted();
        say(`أفتح تخزينتك (${index + 1} من ${files.length})…`);
        const opened = await runSaveJob({ ...jobOptions(event, {
          serverUrl: options.serverUrl, workerKey: options.workerKey, useRemoteOracle: options.useRemoteOracle,
          proxyUrl: options.proxyUrl, oracleHost: options.oracleHost, platform: ps4 ? 'ps4' : 'ps5',
        }, signal), operation: 'decrypt', inputs: file.inputs });
        temps.push(opened.temporaryId);
        const sav = await findFile(opened.workspace, name => /^save_main_\d+\.sav$/i.test(name));
        if (!sav) continue;
        const result = await runDl2(jobOptions(event, {}, signal), ['inspect', sav], signal);
        const id = `dl2-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        edits.set(id, { sender: event.sender, temps, sav, root: await saveRootOf(sav, opened.workspace), file, ps4, source, titleId, user, profile });
        keep = true;
        return { editId: id, titleId, save: file.name, weapons: result.weapons, items: Array.isArray(result.items) ? result.items : [], trees: result.trees || {}, outfits: Array.isArray(result.outfits) ? result.outfits : [], skills: Array.isArray(result.skills) ? result.skills : null,
          extras: result.extras && typeof result.extras === 'object' ? result.extras : null };
      }
      throw new Error('ما لقيت ملف تقدّم داينق لايت 2 (save_main) في تخزينتك.');
    } finally {
      if (!keep) for (const temp of temps) await temporaryStore.release(temp).catch(() => {});
    }
  }));

  // Weapons SMSM offers (name + type) and names for the IDs found in saves.
  ipcMain.handle('smsm:dl2-weapons', () => {
    try { return JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'smsm_dl2_weapons.json'), 'utf8')); } catch { return null; }
  });
  ipcMain.handle('smsm:dl2-cancel', (_event, id) => dropEdit(id));
  // GTA V vehicles SMSM offers for the garage (name, display name, type, class).
  ipcMain.handle('smsm:gta5-vehicles', () => {
    try { return JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'smsm_gta5_vehicles.json'), 'utf8')); } catch { return null; }
  });
  // GTA V paint colours (index, name, hex).
  ipcMain.handle('smsm:gta5-colours', () => {
    try { return JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'smsm_gta5_colours.json'), 'utf8')); } catch { return null; }
  });

  // GTA V wheels per wheel type: [mod index, name, picture, chrome].
  ipcMain.handle('smsm:gta5-wheels', () => {
    try { return JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'smsm_gta5_wheels.json'), 'utf8')); } catch { return null; }
  });

  ipcMain.handle('smsm:dl2-apply', (event, options = {}) => saveOperation(event, async signal => {
    const session = edits.get(options.editId);
    if (!session || session.sender !== event.sender) throw new Error('افتح التخزينة من جديد.');
    // Dying Light 1: the chosen game slot (its own save file and folder).
    const dl1 = session.game === 'dl1';
    const gta5 = session.game === 'gta5';
    const picked = dl1 || gta5 ? session.slots[Number(options.slot)] : null;
    if ((dl1 || gta5) && !picked) throw new Error('اختر خانة الحفظ من جديد.');
    const edit = dl1 || gta5 ? { ...session, sav: picked.sav, root: picked.root, file: picked.file } : session;
    // GTA V: money and full skills per character (0 Michael, 1 Franklin, 2 Trevor) and garage vehicles.
    const gtaChanges = { money: {}, skills: [], people: {}, director: false, properties: {}, collect: [], completion: false, spawn: '', garage: [] };
    if (gta5) {
      const asked = options.gta5 && typeof options.gta5 === 'object' ? options.gta5 : {};
      for (const [key, value] of Object.entries(asked.money && typeof asked.money === 'object' ? asked.money : {})) {
        if (/^[012]$/.test(key) && Number.isInteger(value) && value >= 0 && value <= 2000000000) gtaChanges.money[key] = value;
      }
      gtaChanges.skills = [...new Set((Array.isArray(asked.skills) ? asked.skills : []).map(String))].filter(key => /^[012]$/.test(key));
      // Per character: full health / armour, no wanted level, special ability 100%, every weapon, full ammo, every outfit.
      for (const [key, want] of Object.entries(asked.people && typeof asked.people === 'object' ? asked.people : {})) {
        if (!/^[012]$/.test(key) || !want || typeof want !== 'object') continue;
        const one = {};
        for (const name of ['health', 'armour', 'wanted', 'special', 'weapons', 'ammo', 'clothes', 'tattoos']) if (want[name] === true) one[name] = true;
        if (Object.keys(one).length) gtaChanges.people[key] = one;
      }
      gtaChanges.director = asked.director === true;
      gtaChanges.collect = [...new Set((Array.isArray(asked.collect) ? asked.collect : []).map(String))].filter(key => ['letters', 'spaceship', 'monkeys'].includes(key));
      gtaChanges.completion = asked.completion === true;
      // A vehicle placed right beside where the player stands in the save (the game's last-vehicle slot).
      if (typeof asked.spawn === 'string' && /^[a-z0-9_]{1,24}$/.test(asked.spawn)) gtaChanges.spawn = asked.spawn;
      // Businesses nobody owns yet: property name -> buyer (0/1/2); the editor skips ones already owned.
      for (const [name, key] of Object.entries(asked.properties && typeof asked.properties === 'object' ? asked.properties : {})) {
        if (/^PROPERTY_[A-Z_]{3,30}$/.test(name) && /^[012]$/.test(String(key))) gtaChanges.properties[name] = String(key);
      }
      const slots = new Set(picked.info.garage.map(car => car.slot));
      if (gtaChanges.spawn) slots.add(21); // the car hack slot: edited on top of the new vehicle
      for (const car of (Array.isArray(asked.garage) ? asked.garage : []).slice(0, 40)) {
        if (!car || !slots.has(Number(car.slot))) continue;
        const one = { slot: Number(car.slot) };
        if (typeof car.model === 'string' && /^[a-z0-9_]{1,24}$/.test(car.model)) one.model = car.model;
        if (typeof car.plate === 'string' && /^[A-Za-z0-9 ]{0,8}$/.test(car.plate)) one.plate = car.plate.toUpperCase();
        const set = {};
        for (const [key, value] of Object.entries(car.set && typeof car.set === 'object' ? car.set : {})) {
          if (/^i[A-Za-z0-9]{1,24}$/.test(key) && Number.isInteger(value) && value >= -1 && value <= 255) set[key] = value;
        }
        if (Object.keys(set).length) one.set = set;
        const mods = {};
        for (const [key, value] of Object.entries(car.mods && typeof car.mods === 'object' ? car.mods : {})) {
          if (/^\d{1,2}$/.test(key) && Number(key) <= 24 && Number.isInteger(value) && value >= 0 && value <= 80) mods[key] = value;
        }
        if (Object.keys(mods).length) one.mods = mods;
        if (Array.isArray(car.vars)) one.vars = car.vars.slice(0, 2).map(value => (value == null ? null : Boolean(value)));
        const flags = {};
        for (const [key, value] of Object.entries(car.flags && typeof car.flags === 'object' ? car.flags : {})) {
          if (['9', '12', '13', '28', '29', '30', '31'].includes(key)) flags[key] = Boolean(value);
        }
        if (Object.keys(flags).length) one.flags = flags;
        if (car.upgrades === true) one.upgrades = true;
        if (Object.keys(one).length > 1) gtaChanges.garage.push(one);
      }
      if (!Object.keys(gtaChanges.money).length && !gtaChanges.skills.length && !Object.keys(gtaChanges.people).length && !gtaChanges.director && !Object.keys(gtaChanges.properties).length && !gtaChanges.collect.length && !gtaChanges.completion && !gtaChanges.spawn && !gtaChanges.garage.length) throw new Error('ما سويت أي تعديل.');
    }
    const swaps = Array.isArray(options.swaps) ? options.swaps.filter(swap => swap && swap.from && swap.to && swap.from !== swap.to) : [];
    const amounts = {};
    for (const [id, value] of Object.entries(options.amounts && typeof options.amounts === 'object' ? options.amounts : {})) {
      const count = Number(value);
      if (/^[A-Za-z][A-Za-z0-9_]*$/.test(id) && Number.isInteger(count) && count >= 1 && count <= 9999) amounts[id] = count;
    }
    const treeKeys = dl1 ? ['agility', 'power', 'survivor', 'legend'] : ['parkour', 'combat'];
    const trees = (Array.isArray(options.trees) ? options.trees : []).filter(key => treeKeys.includes(key));
    const name = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
    const adds = (Array.isArray(options.adds) ? options.adds : []).slice(0, 500)
      .filter(add => add && name.test(String(add.id)) && name.test(String(add.like)))
      .map(add => ({ id: String(add.id), like: String(add.like) }));
    const skills = [...new Set((Array.isArray(options.skills) ? options.skills : []).map(String))].filter(id => /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(id)).slice(0, 100);
    // DL1 weapon upgrades: { weapon: { plan, parts, tough } }, the same for all weapons, and ammo counts.
    const spec = value => (value && typeof value === 'object' ? {
      ...(typeof value.plan === 'string' && /^(None|Craftplan_[A-Za-z0-9_]{1,60})$/.test(value.plan) ? { plan: value.plan } : {}),
      ...(value.parts ? { parts: true } : {}), ...(value.tough ? { tough: true } : {}) } : {});
    const upgrades = {};
    if (dl1) for (const [id, value] of Object.entries(options.upgrades && typeof options.upgrades === 'object' ? options.upgrades : {}).slice(0, 500)) {
      if (name.test(id) && Object.keys(spec(value)).length) upgrades[id] = spec(value);
    }
    const upgradeAll = dl1 ? spec(options.upgradeAll) : {};
    const ammo = {};
    if (dl1) for (const [id, value] of Object.entries(options.ammo && typeof options.ammo === 'object' ? options.ammo : {}).slice(0, 50)) {
      if (/^\d{1,6}$/.test(id) && Number.isInteger(value) && value >= 0 && value <= 9999) ammo[id] = value;
    }
    const cash = Number.isInteger(options.cash) && options.cash >= 0 && options.cash <= (dl1 ? 9999999 : 99999999) ? options.cash : null;
    // DL2: health/stamina upgrade levels and unbreakable hand weapons.
    const vitals = {};
    if (!dl1) for (const key of ['health', 'stamina']) {
      const value = options.vitals?.[key];
      if (Number.isInteger(value) && value >= 1 && value <= 26) vitals[key] = value;
    }
    const tough = !dl1 && options.tough === true;
    if (!gta5 && !swaps.length && !Object.keys(amounts).length && !trees.length && !adds.length && !skills.length && cash === null && !Object.keys(upgrades).length && !Object.keys(upgradeAll).length && !Object.keys(ammo).length && !Object.keys(vitals).length && !tough) throw new Error('ما سويت أي تعديل.');
    const accountId = String(options.accountId || '').toLowerCase();
    if (!/^[0-9a-f]{16}$/.test(accountId)) throw new Error('ما عرفت رقم حساب هذا المستخدم. اختر «حدّث قائمة المستخدمين» وجرّب مرة ثانية.');
    const say = label => { if (!event.sender.isDestroyed()) event.sender.send('save-editor:event', { type: 'smsm-progress', label }); };
    try {
      say('أطبّق تعديلاتك…');
      const work = await temporaryStore.create('smsm-dl2-');
      edit.temps.push(work.id);
      const list = path.join(work.directory, 'swaps.json');
      const edited = path.join(work.directory, 'edited.sav');
      await fs.writeFile(list, JSON.stringify(gta5 ? gtaChanges : { swaps, amounts, trees, adds, skills, cash, upgrades, upgradeAll, ammo, vitals, tough }));
      // GTA V "in the car" save: everything goes into a new slot; the original slot stays as it is.
      const fresh = gta5 && gtaChanges.spawn && edit.ps4 ? await newGtaSlot(edit, work.directory, signal) : null;
      const target = fresh ? { ...edit, sav: fresh.sav, root: fresh.root } : edit;
      const changed = await runDl2(jobOptions(event, {}, signal), ['apply', target.sav, edited, list], signal, gta5 ? 'poc.smsm_gta5' : dl1 ? 'poc.smsm_dl1' : 'poc.smsm_dl2');
      await fs.copyFile(edited, target.sav);
      const title = fresh && (changed.changed || []).find(line => String(line).startsWith('title '));
      if (title) {
        for (const file of fresh.sfos) {
          const buffer = await fs.readFile(file);
          if (setSfoText(buffer, 'SUBTITLE', String(title).slice(6))) await fs.writeFile(file, buffer);
        }
      }
      // Dying Light 1 keeps a backup copy next to the save: give it the same edits.
      const backup = path.join(path.dirname(edit.sav), `BACKUP_${path.basename(edit.sav)}`);
      if (dl1 && await exists(backup)) await fs.copyFile(edited, backup);
      say('أشفّر التخزينة على حسابك…');
      const output = path.join(work.directory, 'result.zip');
      await runSaveJob({ ...jobOptions(event, {
        serverUrl: options.serverUrl, workerKey: options.workerKey, useRemoteOracle: options.useRemoteOracle,
        proxyUrl: options.proxyUrl, oracleHost: options.oracleHost, platform: edit.ps4 ? 'ps4' : 'ps5',
      }, signal), operation: 'encrypt', workspace: target.root, output, accountId,
      ...(edit.ps4 ? {} : { batchSaveName: edit.file.name.replace(/^sdimg_/i, '') }) });
      const opened = path.join(work.directory, 'out');
      await zip(signal, 'extract', output, opened);
      // The whole game folder (other saves as they are) with the edited save in place.
      const destination = path.join(edit.profile, 'Other Needed Data', 'SMSM-edit', edit.titleId);
      await fs.rm(destination, { recursive: true, force: true });
      await makeFolder(destination);
      await fs.cp(edit.source, destination, { recursive: true });
      if (edit.ps4) {
        const pairs = await ps4Pairs(opened, edit.titleId, signal);
        if (pairs.length !== 1) throw new Error('نتيجة التشفير غير متوقعة.');
        await fs.copyFile(pairs[0].image, path.join(destination, fresh ? `sdimg_${fresh.name}` : path.basename(edit.file.inputs[0])));
        await fs.copyFile(pairs[0].key, path.join(destination, fresh ? `${fresh.name}.bin` : path.basename(edit.file.inputs[1])));
      } else {
        const images = (await fs.readdir(opened, { withFileTypes: true })).filter(entry => entry.isFile());
        if (images.length !== 1) throw new Error('نتيجة التشفير غير متوقعة.');
        await fs.copyFile(path.join(opened, images[0].name), path.join(destination, edit.file.name));
      }
      say('خلصت ✓');
      return { folder: destination, changed: changed.changed, ...(fresh ? { newSlot: fresh.number + 1 } : {}) };
    } finally {
      await dropEdit(options.editId);
    }
  }));
}

// Function = Set a text field of a PS4 param.sfo in place (within its reserved size).
function setSfoText(buffer, key, value) {
  if (buffer.readUInt32LE(0) !== 0x46535000) return false;
  const keys = buffer.readUInt32LE(8);
  const data = buffer.readUInt32LE(12);
  const count = buffer.readUInt32LE(16);
  for (let index = 0; index < count; index++) {
    const at = 20 + index * 16;
    const start = keys + buffer.readUInt16LE(at);
    if (buffer.toString('utf8', start, buffer.indexOf(0, start)) !== key || buffer.readUInt16LE(at + 2) !== 0x0204) continue;
    const room = buffer.readUInt32LE(at + 8);
    let bytes = Buffer.from(value, 'utf8');
    while (bytes.length >= room) bytes = Buffer.from(value = [...value].slice(0, -1).join(''), 'utf8');
    const offset = data + buffer.readUInt32LE(at + 12);
    buffer.fill(0, offset, offset + room);
    bytes.copy(buffer, offset);
    buffer.writeUInt32LE(bytes.length + 1, at + 4);
    return true;
  }
  return false;
}

// Function = Copy a GTA V story slot to the first free slot number (its own save folder in Load Game).
async function newGtaSlot(edit, folder, signal) {
  const taken = new Set((await ps4Pairs(edit.source, edit.titleId, signal)).map(pair => Number(/SGTA5(\d+)$/i.exec(pair.name)?.[1])));
  const number = Array.from({ length: 15 }, (_, index) => index).find(index => !taken.has(index));
  if (number == null) throw new Error('كل خانات الحفظ (15) مليانة في قراند. امسح خانة من اللعبة وجرّب.');
  const inner = `SGTA5${String(number).padStart(4, '0')}`;
  const name = `SAVEDATA${inner}`;
  const old = String(edit.file.name).replace(/^sdimg_/i, '');
  if (!/^SAVEDATASGTA5\d{4}$/i.test(old)) throw new Error('شكل خانة الحفظ غير متوقع.');
  const root = path.join(folder, 'new-slot', name);
  await fs.cp(edit.root, root, { recursive: true });
  const sav = path.join(root, path.relative(edit.root, path.dirname(edit.sav)), inner);
  await fs.rename(path.join(root, path.relative(edit.root, edit.sav)), sav);
  const sfos = [];
  for (const file of ['param.sfo', 'sce_paramsfo1']) {
    const full = path.join(root, 'sce_sys', file);
    if (!await exists(full)) continue;
    const buffer = await fs.readFile(full);
    for (let at = buffer.indexOf(old); at >= 0; at = buffer.indexOf(old, at + 1)) buffer.write(name, at, 'latin1');
    await fs.writeFile(full, buffer);
    sfos.push(full);
  }
  return { root, sav, name, number, sfos };
}

module.exports = { registerReadySave, buildPlan, collectPieces, serverStatus, slotParts, extraSlots, progressFile, readCatalog, ps4Pairs };
