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

  ipcMain.handle('smsm:ready-apply', (event, options = {}) => saveOperation(event, async signal => {
    const plan = plans.get(options.planId);
    if (!plan || plan.sender !== event.sender) throw new Error('اختر التخزينة الجاهزة من جديد.');
    const target = plan.targets.find(entry => entry.id === options.entryId) || plan.targets[0];
    // Progress: reading your own save = 1 step; each save = decrypt (if encrypted) + encrypt + store.
    const totalSteps = 1 + plan.items.reduce((sum, item) => sum + (item.kind === 'encrypted' ? 3 : 2), 0);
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

      // 2) Encrypt every save one at a time.
      const done = [];
      for (const [index, item] of plan.items.entries()) {
        signal.throwIfAborted();
        const step = `(${index + 1} من ${total}) ${item.name}`;
        let root = item.root;
        if (item.kind === 'encrypted') {
          say(`${step}: أفك تشفيرها…`);
          const opened = await runSaveJob(job({ operation: 'decrypt', inputs: [item.file] }));
          temps.push(opened.temporaryId);
          root = (await decryptedRoot(opened.workspace, signal)).root;
          say(`${step}: انفك تشفيرها ✓`, 1);
        }
        say(`${step}: أربطها بحسابك ومنطقتك…`);
        await fs.writeFile(path.join(root, 'sce_sys', 'keystone'), keystone);
        say(`${step}: أشفّرها…`);
        const result = await temporary('smsm-ready-out-');
        const output = path.join(result.directory, 'result.zip');
        await runSaveJob(job({ operation: 'encrypt', workspace: root, output, accountId, batchSaveName: item.name }));
        say(`${step}: تشفّرت ✓`, 1);
        const images = path.join(result.directory, 'image');
        await zip(signal, 'extract', output, images);
        const files = (await fs.readdir(images, { withFileTypes: true })).filter(entry => entry.isFile());
        if (files.length !== 1) throw new Error('نتيجة التشفير غير متوقعة.');
        const image = path.join(images, files[0].name);
        const current = (await pcStore.inventory()).entries.find(entry => entry.id === target.id);
        const existing = current?.files.find(file => sameName(file.file, item.name));
        say(`${step}: أحطها في قائمة الرفع…`);
        if (existing) {
          const replaced = await pcStore.replace(target.id, existing.file, image);
          done.push({ name: item.name, replaced: true, backup: replaced.backup });
        } else {
          const { record } = await pcStore.selectedTitle(target.id);
          await fs.copyFile(image, path.join(record.folder, item.name), require('node:fs').constants.COPYFILE_EXCL);
          done.push({ name: item.name, replaced: false });
        }
        say(`${step}: صارت في قائمة الرفع ✓`, 1);
      }
      say(`خلصت! ${done.length} تخزينة جاهزة للرفع.`);
      return { titleId: plan.titleId, entryId: target.id, owner: target.owner, accountId, ownAccountId, done };
    } finally {
      for (const id of temps) await temporaryStore.release(id).catch(() => {});
      await dropPlan(options.planId);
    }
  }));
}

module.exports = { registerReadySave, buildPlan, collectPieces, serverStatus };
