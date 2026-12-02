const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { create } = require('../electron/update_prompt.js');

const result = {
  currentVersion: '0.4.15', latestVersion: '0.4.16', updateAvailable: true,
  downloadUrl: 'https://github.com/L1112233DDD/save-ps5-smsm/releases/tag/v0.4.16',
};
const tick = () => new Promise(resolve => setImmediate(resolve));

// Function = Update Fixture
function fixture(t, options = {}) {
  const dom = new JSDOM('<dialog id="updateRequiredDialog"><p id="updateRequiredVersions"></p><p id="updateRequiredPackage"></p><pre id="updateRequiredNotes"></pre><p id="updateRequiredStatus"></p><button id="updateRequiredDownload">Download</button><button id="updateRequiredLater">Download Later</button></dialog>');
  const { document } = dom.window;
  const dialog = document.getElementById('updateRequiredDialog');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new dom.window.Event('close')); };
  const calls = { download: [] };
  const api = create(document, {
    onDownload: async url => { calls.download.push(url); }, ...options,
  });
  t.after(() => { api.dispose(); dom.window.close(); });
  return { dom, document, dialog, calls, api };
}

test('only a confirmed available update opens the version prompt', t => {
  const f = fixture(t);
  assert.equal(f.api.offer({ ...result, updateAvailable: false }), false);
  assert.equal(f.api.offer(null), false);
  assert.equal(f.dialog.open, false);
  assert.equal(f.api.offer(result), true);
  assert.equal(f.dialog.open, true);
  assert.match(f.document.getElementById('updateRequiredVersions').textContent, /0\.4\.15.*0\.4\.16/);
  const cancel = new f.dom.window.Event('cancel', { cancelable: true });
  assert.equal(f.dialog.dispatchEvent(cancel), false);
  assert.equal(cancel.defaultPrevented, true);
  assert.equal(f.dialog.open, true);
  f.dialog.close();
  assert.equal(f.dialog.open, true, 'An explicit Download Later choice dismisses the update prompt');
});

test('a matched system asset is named and an unmatched system has an explicit release-page fallback', t => {
  const f = fixture(t);
  f.api.offer({ ...result, systemLabel: 'Windows x64', assetName: 'Save-PS5-SMSM-Setup-0.4.16.exe', downloadMatched: true });
  assert.equal(f.document.getElementById('updateRequiredPackage').textContent, 'Download for Windows x64: Save-PS5-SMSM-Setup-0.4.16.exe');
  const other = fixture(t);
  other.api.offer({ ...result, systemLabel: 'Linux arm64', assetName: '', downloadMatched: false });
  assert.match(other.document.getElementById('updateRequiredPackage').textContent, /Linux arm64.*Choose the package.*official releases page/);
});

test('release notes stay literal text and update with the offered release', t => {
  const f = fixture(t);
  const notes = '## Changes\n- Fixed transfers\n<img src="bad" onerror="throw 1">\n<script>throw 2</script>';
  f.api.offer({ ...result, releaseNotes: notes });
  const box = f.document.getElementById('updateRequiredNotes');
  assert.equal(box.textContent, notes);
  assert.equal(box.children.length, 0);
  f.api.offer({ ...result, latestVersion: '0.4.17', releaseNotes: 'New release notes' });
  assert.equal(box.textContent, 'New release notes');
  assert.match(f.document.getElementById('updateRequiredVersions').textContent, /0\.4\.17/);
});

test('an update with no release notes shows a clear fallback', t => {
  const f = fixture(t);
  f.api.offer(result);
  assert.equal(f.document.getElementById('updateRequiredNotes').textContent, 'No release notes were provided for this version.');
});

test('a newer offer refreshes the open popup before its download URL changes', async t => {
  const f = fixture(t);
  f.api.offer(result);
  const latest = { ...result, latestVersion: '0.4.17', systemLabel: 'Windows x64',
    assetName: 'Save-PS5-SMSM-Setup-0.4.17.exe', downloadMatched: true,
    downloadUrl: 'https://github.com/L1112233DDD/save-ps5-smsm/releases/download/v0.4.17/Save-PS5-SMSM-Setup-0.4.17.exe' };
  f.api.offer(latest);
  assert.equal(f.dialog.open, true);
  assert.match(f.document.getElementById('updateRequiredVersions').textContent, /Available: 0\.4\.17/);
  assert.match(f.document.getElementById('updateRequiredPackage').textContent, /Windows x64.*0\.4\.17\.exe/);
  f.document.getElementById('updateRequiredDownload').click(); await tick();
  assert.deepEqual(f.calls.download, [latest.downloadUrl]);
});

test('active work defers the popup until a safe state and does not interrupt the operation', t => {
  let busy = true;
  const f = fixture(t, { canPresent: () => !busy });
  f.api.offer(result);
  assert.equal(f.dialog.open, false);
  f.document.dispatchEvent(new f.dom.window.Event('garlic-ui-busy'));
  assert.equal(f.dialog.open, false);
  busy = false;
  f.document.dispatchEvent(new f.dom.window.Event('transfer-state-changed'));
  assert.equal(f.dialog.open, true);
});

test('a pending update rechecks quiet completion and tolerates startup state not being ready', t => {
  const f = fixture(t);
  let later, timers = 0, cleared = 0, ready = false;
  t.mock.method(f.dom.window, 'setTimeout', callback => { timers++; later = callback; return 7; });
  t.mock.method(f.dom.window, 'clearTimeout', id => { assert.equal(id, 7); cleared++; });
  f.api.dispose();
  const api = create(f.document, { canPresent: () => { if (!ready) throw new Error('Workspace not initialized'); return true; } });
  t.after(() => api.dispose());
  api.offer(result); api.present();
  assert.equal(timers, 1);
  ready = true;
  later();
  assert.equal(f.dialog.open, true);
  assert.equal(timers, 1);
  assert.equal(cleared, 0, 'The firing timer was already released');
});

test('account-name writes finish before blocking and a failed flush leaves editing available', async t => {
  let valid = false, flushes = 0;
  const f = fixture(t, { beforePresent: async () => { flushes++; if (!valid) throw new Error('Name already in use.'); } });
  f.api.offer(result); await tick();
  assert.equal(f.dialog.open, false);
  assert.equal(flushes, 1);
  valid = true;
  f.document.dispatchEvent(new f.dom.window.Event('transfer-state-changed')); await tick();
  assert.equal(f.dialog.open, true);
  assert.equal(flushes, 2);
});

test('activity starting during account flush defers the popup and uses the latest offered asset', async t => {
  let flush, busy = false;
  const f = fixture(t, { canPresent: () => !busy, beforePresent: () => new Promise(resolve => { flush = resolve; }) });
  f.api.offer(result); await tick();
  busy = true;
  f.api.offer({ ...result, latestVersion: '0.4.17', downloadUrl: result.downloadUrl.replace('0.4.16', '0.4.17') });
  flush(); await tick();
  assert.equal(f.dialog.open, false);
  busy = false;
  f.api.present(); await tick();
  flush(); await tick();
  assert.equal(f.dialog.open, true);
  assert.match(f.document.getElementById('updateRequiredVersions').textContent, /0\.4\.17/);
  f.document.getElementById('updateRequiredDownload').click(); await tick();
  assert.deepEqual(f.calls.download, [result.downloadUrl.replace('0.4.16', '0.4.17')]);
});

test('Download opens the verified page once while pending and keeps its prompt available', async t => {
  let complete;
  const urls = [];
  const f = fixture(t, { onDownload: url => { urls.push(url); return new Promise(resolve => { complete = resolve; }); } });
  f.api.offer(result);
  const button = f.document.getElementById('updateRequiredDownload');
  button.click(); button.click();
  assert.deepEqual(urls, [result.downloadUrl]);
  assert.equal(button.disabled, true);
  complete(); await tick();
  assert.equal(button.disabled, false);
  assert.equal(f.dialog.open, true);
  assert.match(f.document.getElementById('updateRequiredStatus').textContent, /Install the update and restart/);
  assert.doesNotMatch(f.document.getElementById('updateRequiredStatus').textContent, /to continue/);
});

test('a browser launch failure stays visible and permits another download attempt', async t => {
  let count = 0;
  const f = fixture(t, { onDownload: async () => { if (++count === 1) throw new Error('Browser unavailable'); } });
  f.api.offer(result);
  const button = f.document.getElementById('updateRequiredDownload');
  button.click(); await tick();
  assert.equal(f.dialog.open, true);
  assert.equal(button.disabled, false);
  assert.match(f.document.getElementById('updateRequiredStatus').textContent, /Browser unavailable/);
  button.click(); await tick();
  assert.equal(count, 2);
  assert.match(f.document.getElementById('updateRequiredStatus').textContent, /download link is open/);
});

test('Download Later dismisses and silences automatic offers and activity events for the session', t => {
  const f = fixture(t);
  f.api.offer(result);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.dialog.open, false);
  assert.equal(f.api.offer(result), false);
  assert.equal(f.api.offer({ ...result, latestVersion: '0.4.99' }), false);
  for (const name of ['garlic-ui-busy', 'transfer-state-changed', 'close']) {
    f.document.dispatchEvent(new f.dom.window.Event(name));
  }
  f.api.present();
  assert.equal(f.dialog.open, false);
  assert.deepEqual(f.calls.download, []);
});

test('session quiet survives recreating the controller while a new session can remind again', t => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const first = fixture(t, { storage });
  first.api.offer(result);
  first.document.getElementById('updateRequiredLater').click();
  assert.equal(values.get('garlic-transfer.update-later'), '1');
  first.api.dispose();
  const restored = create(first.document, { storage });
  t.after(() => restored.dispose());
  assert.equal(restored.offer(result), false);
  assert.equal(first.dialog.open, false);
  const fresh = fixture(t, { storage: { getItem: () => null, setItem() {} } });
  assert.equal(fresh.api.offer(result), true);
  assert.equal(fresh.dialog.open, true);
});

test('manual checks can reopen after Later without enabling automatic reminders again', t => {
  const f = fixture(t);
  f.api.offer(result);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.api.offer(result, { force: true }), true);
  assert.equal(f.dialog.open, true);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.api.offer(result), false);
  assert.equal(f.dialog.open, false);
});

test('Download Later still silences the current session if storage is unavailable', t => {
  const storage = { getItem() { throw new Error('Storage unavailable'); }, setItem() { throw new Error('Storage unavailable'); } };
  const f = fixture(t, { storage });
  f.api.offer(result);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.dialog.open, false);
  assert.equal(f.api.offer(result), false);
  assert.equal(f.api.offer(result, { force: true }), true);
  assert.equal(f.dialog.open, true);
});

test('Download Later cancels an outstanding deferred account flush before it can show', async t => {
  let finish;
  const f = fixture(t, { beforePresent: () => new Promise(resolve => { finish = resolve; }) });
  f.api.offer(result); await tick();
  assert.equal(f.dialog.open, false);
  f.document.getElementById('updateRequiredLater').click();
  finish(); await tick();
  f.api.present();
  assert.equal(f.dialog.open, false);
  assert.equal(f.api.offer(result), false);
});

test('Later and disposal cancel account preparation before its queued callback begins', async t => {
  for (const action of ['later', 'dispose']) {
    let flushes = 0;
    const f = fixture(t, { beforePresent: async () => { flushes++; } });
    f.api.offer(result);
    if (action === 'later') f.document.getElementById('updateRequiredLater').click();
    else f.api.dispose();
    await tick();
    assert.equal(flushes, 0, action);
    assert.equal(f.dialog.open, false, action);
  }
});

test('a manual offer after queued preparation was cancelled completes its own account flush before showing', async t => {
  let flushes = 0, finish;
  const f = fixture(t, { beforePresent: () => {
    flushes++;
    return new Promise(resolve => { finish = resolve; });
  } });
  f.api.offer(result);
  f.document.getElementById('updateRequiredLater').click();
  const newer = { ...result, latestVersion: '0.4.17' };
  queueMicrotask(() => f.api.offer(newer, { force: true }));
  await tick();
  assert.equal(flushes, 1);
  assert.equal(f.dialog.open, false, 'The manual offer must wait for its own preparation');
  finish(); await tick();
  assert.equal(f.dialog.open, true);
  assert.match(f.document.getElementById('updateRequiredVersions').textContent, /0\.4\.17/);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.api.offer(newer), false, 'Manual checking must not clear the quiet session preference');
});

test('a pending download cannot change a new manually opened prompt after Later', async t => {
  let finish;
  const f = fixture(t, { onDownload: () => new Promise(resolve => { finish = resolve; }) });
  f.api.offer(result);
  f.document.getElementById('updateRequiredDownload').click();
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.dialog.open, false);
  const newest = { ...result, latestVersion: '0.4.17', downloadUrl: result.downloadUrl.replace('0.4.16', '0.4.17') };
  f.api.offer(newest, { force: true });
  assert.equal(f.dialog.open, true);
  assert.match(f.document.getElementById('updateRequiredVersions').textContent, /0\.4\.17/);
  const message = f.document.getElementById('updateRequiredStatus').textContent;
  finish(); await tick();
  assert.equal(f.document.getElementById('updateRequiredStatus').textContent, message);
  assert.equal(f.document.getElementById('updateRequiredDownload').disabled, false);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(f.api.offer(newest), false);
});

test('cleanup cancels deferred prompt checks and removes button listeners', t => {
  const f = fixture(t, { canPresent: () => false });
  f.api.offer(result);
  f.api.dispose();
  f.dialog.open = false;
  assert.equal(f.api.offer(result), false);
  f.document.dispatchEvent(new f.dom.window.Event('garlic-ui-busy'));
  assert.equal(f.dialog.open, false);
  f.document.getElementById('updateRequiredDownload').click();
  assert.deepEqual(f.calls.download, []);
});

// Function = Update App Fixture
async function app(t, checkForUpdates) {
  const root = path.resolve(__dirname, '..'), errors = [], downloads = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'electron/index.html'), 'utf8'), {
    url: `file://${path.join(root, 'electron/index.html')}`, runScripts: 'dangerously', resources: 'usable', virtualConsole: console,
    beforeParse(window) {
      window.eval(fs.readFileSync(path.join(__dirname, 'fixtures/cmp_bridge.js'), 'utf8'));
      const { loadSkins, getSkinMascot } = require('../electron/skins.cjs');
      const bundled = path.join(root, 'electron/skins');
      window.saveTransfer.getSkins = async () => loadSkins(bundled, '/missing');
      window.saveTransfer.getSkinMascot = async id => getSkinMascot(bundled, '/missing', id);
      window.saveTransfer.checkForUpdates = checkForUpdates;
      window.saveTransfer.openUpdate = async url => { downloads.push(url); };
    },
  });
  t.after(() => dom.window.close());
  await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
  return { window: dom.window, document: dom.window.document, downloads, errors };
}

async function until(check, message) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    assert.ok(Date.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('startup reminders can be deferred and the manual Check for updates can reopen them', async t => {
  let resolveStartup, checks = 0;
  const f = await app(t, () => ++checks === 1 ? new Promise(resolve => { resolveStartup = resolve; }) : Promise.resolve(result));
  resolveStartup(result);
  const dialog = f.document.getElementById('updateRequiredDialog');
  await until(() => dialog.open, 'The startup update popup did not open');
  // Save PS5 SMSM: the update starts downloading by itself as soon as the popup opens.
  await until(() => f.downloads.length === 1, 'The popup did not start the update by itself');
  assert.deepEqual(f.downloads, [result.downloadUrl]);
  assert.equal(dialog.open, true);
  assert.equal(f.document.getElementById('updateRequiredExit'), null);
  assert.deepEqual([...dialog.querySelectorAll('button')].map(button => button.textContent), ['Download update', 'Download Later']);
  assert.match(f.document.getElementById('updateRequiredDescription').textContent, /Download Later/);
  assert.doesNotMatch(f.document.getElementById('updateRequiredDescription').textContent, /restart.*to continue/);
  f.document.getElementById('updateRequiredLater').click();
  assert.equal(dialog.open, false);
  f.document.dispatchEvent(new f.window.Event('transfer-state-changed'));
  await tick();
  assert.equal(dialog.open, false);
  f.document.getElementById('updateCheckBtn').click();
  await until(() => checks === 2 && !f.document.getElementById('updateCheckBtn').disabled, 'Manual checking did not finish');
  assert.equal(dialog.open, true);
  assert.deepEqual(f.errors, []);
});

test('offline and current-version update checks do not block the app', async t => {
  const f = await app(t, async () => { throw new Error('Offline'); });
  await tick();
  assert.equal(f.document.getElementById('updateRequiredDialog').open, false);
  f.window.saveTransfer.checkForUpdates = async () => ({ ...result, updateAvailable: false });
  f.document.getElementById('updateCheckBtn').click();
  await until(() => !f.document.getElementById('updateCheckBtn').disabled, 'Current-version checking did not finish');
  assert.equal(f.document.getElementById('updateRequiredDialog').open, false);
  assert.equal(f.document.getElementById('updateStatus').textContent, 'You are up to date.');
  assert.deepEqual(f.errors, []);
});

test('a late startup reply cannot replace a newer manual update and its download link', async t => {
  let resolveStartup, checks = 0;
  const startup = new Promise(resolve => { resolveStartup = resolve; });
  const newer = { ...result, latestVersion: '0.4.17', downloadUrl: result.downloadUrl.replace('0.4.16', '0.4.17') };
  const f = await app(t, () => ++checks === 1 ? startup : Promise.resolve(newer));
  f.document.getElementById('updateCheckBtn').click();
  const dialog = f.document.getElementById('updateRequiredDialog');
  await until(() => dialog.open, 'The manual update popup did not open');
  const versions = f.document.getElementById('updateRequiredVersions');
  assert.match(versions.textContent, /0\.4\.17/);
  const message = f.document.getElementById('updateStatus').textContent;
  const status = f.document.getElementById('status').textContent;
  resolveStartup(result);
  await tick();
  assert.match(versions.textContent, /0\.4\.17/);
  assert.equal(f.document.getElementById('updateStatus').textContent, message);
  assert.equal(f.document.getElementById('status').textContent, status);
  // Save PS5 SMSM: the newer update starts downloading by itself.
  await until(() => f.downloads.length === 1, 'The manual update did not start by itself');
  f.document.getElementById('updateRequiredLater').click();
  f.document.getElementById('updateOpenBtn').click();
  await until(() => f.downloads.length === 2, 'The settings update link did not open');
  assert.deepEqual(f.downloads, [newer.downloadUrl, newer.downloadUrl]);
  assert.deepEqual(f.errors, []);
});

test('a superseded startup reply cannot interrupt pending or completed manual checks', async t => {
  for (const outcome of ['current', 'error']) {
    let resolveStartup, finishManual, failManual, checks = 0;
    const startup = new Promise(resolve => { resolveStartup = resolve; });
    const manual = new Promise((resolve, reject) => { finishManual = resolve; failManual = reject; });
    const f = await app(t, () => ++checks === 1 ? startup : manual);
    const button = f.document.getElementById('updateCheckBtn');
    button.click();
    resolveStartup(result);
    await tick();
    assert.equal(button.disabled, true, outcome);
    assert.equal(f.document.getElementById('updateStatus').textContent, 'Checking for updates…', outcome);
    assert.equal(f.document.getElementById('updateRequiredDialog').open, false, outcome);
    assert.equal(f.document.getElementById('updateOpenBtn').hidden, true, outcome);
    if (outcome === 'current') finishManual({ ...result, updateAvailable: false });
    else failManual(new Error('Manual network error'));
    await until(() => !button.disabled, 'The manual update check did not finish');
    assert.equal(f.document.getElementById('updateStatus').textContent, outcome === 'current'
      ? 'You are up to date.' : 'Could not check for updates: Manual network error');
    assert.equal(f.document.getElementById('updateRequiredDialog').open, false, outcome);
    assert.equal(f.document.getElementById('updateOpenBtn').hidden, true, outcome);
    assert.deepEqual(f.errors, []);
  }
});
