const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const pause = () => new Promise(resolve => setTimeout(resolve, 5));

// Function = Wait For UI
async function until(condition) {
  const deadline = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() >= deadline) assert.fail('Library workflow did not settle');
    await pause();
  }
}

// Function = Library Fixture
async function fixture(t) {
  const errors = [], virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const info = { root: '/test/workspace', files: [{ path: 'game.dat', size: 8 }],
    titleId: 'PPSA12345', accountId: '0102030405060708', gameName: 'Adventure Game' };
  const result = { workspace: info.root, archivePath: '/test/decrypted.zip', info };
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'electron/index.html'), 'utf8'), {
    url: `file://${path.join(root, 'electron/index.html')}`, runScripts: 'dangerously', resources: 'usable', virtualConsole,
    beforeParse(window) {
      window.TextEncoder = TextEncoder; window.TextDecoder = TextDecoder;
      window.eval(fs.readFileSync(path.join(__dirname, 'fixtures/cmp_bridge.js'), 'utf8'));
      window.saveTransfer.getSkins = async () => ({ skins: [
        { id: 'cmp', name: 'Spicy Garlic', colors: {} }, { id: 'chill', name: 'Chill Onion', colors: {} },
      ], warnings: [] });
      window.saveTransfer.getSkinMascot = async () => ({ mascot: 'data:image/png;base64,AA==' });
      window.saveTransfer.checkForUpdates = async () => ({ updateAvailable: false });
      window.saveEditor.localFile = async () => ['/test/save'];
      window.saveEditor.chooseInput = async () => ['/test/external.zip'];
      window.saveEditor.run = async () => result;
    },
  });
  t.after(() => dom.window.close());
  await new Promise(resolve => dom.window.addEventListener('load', resolve, { once: true }));
  const { window } = dom, { document } = window;
  const el = id => document.getElementById(id);
  await until(() => document.body.dataset.layout === 'cmp');
  document.querySelector('[data-page="library"]').click();
  await until(() => document.querySelector('#cmpLibraryTree .cmp-file-open') && !el('refreshMySavesBtn').disabled);
  return { dom, window, document, el, errors, result,
    step: number => document.querySelector(`.wizard-step[data-step="${number}"]`),
    panel: number => document.querySelector(`.wizard-panel[data-wizard="${number}"]`),
    idle: () => until(() => !el('refreshMySavesBtn').disabled),
  };
}

// Function = Check Library Step
function current(f, step) {
  assert.deepEqual([...f.document.querySelectorAll('#libraryPage .wizard-panel.active')].map(panel => panel.dataset.wizard), [String(step)]);
  for (const panel of f.document.querySelectorAll('#libraryPage .wizard-panel')) {
    assert.equal(panel.hidden, panel.dataset.wizard !== String(step));
  }
}

test('local saves follow Browse, Select and Edit without showing another panel below them', async t => {
  const f = await fixture(t);
  current(f, 0);
  assert.equal(f.el('selectedSavePanel').closest('[data-wizard]').dataset.wizard, '1');
  assert.equal(f.step(1).disabled, true); assert.equal(f.step(2).disabled, true);
  f.step(1).click(); f.step(2).click(); current(f, 0);

  f.document.querySelector('#cmpLibraryTree .cmp-file-open').click();
  current(f, 1);
  assert.equal(f.el('selectedSavePanel').hidden, false);
  assert.equal(f.el('workspaceAccountControls').parentElement, f.el('selectedSavePanel'));
  assert.equal(f.document.activeElement, f.el('mySaveDecryptBtn'));
  assert.equal(f.step(2).disabled, true);
  f.step(2).click(); current(f, 1);
  f.panel(1).querySelector('[data-go="0"]').click(); current(f, 0);
  f.step(1).click(); current(f, 1);

  let finish;
  f.window.saveEditor.run = () => new Promise(resolve => { finish = resolve; });
  f.el('mySaveDecryptBtn').click();
  await until(() => finish);
  assert.equal(f.step(0).disabled, true); assert.equal(f.step(1).disabled, true);
  f.step(0).click(); current(f, 1);
  finish(f.result); await f.idle();
  current(f, 2);
  assert.ok(f.el('workspaceAccountControls').closest('.workspace-header'));
  f.panel(2).querySelector('[data-go="1"]').click(); current(f, 1);
  assert.equal(f.el('workspacePanel').hidden, false, 'Going back retains the decrypted workspace');
  f.step(2).click(); current(f, 2);
  f.el('closeWorkspaceBtn').click(); await f.idle(); current(f, 1);
  assert.equal(f.el('workspacePanel').hidden, true);
  assert.equal(f.step(2).disabled, true);
  assert.deepEqual(f.errors, []);
});

test('external decrypted workspaces skip an empty Select step and return to Browse', async t => {
  const f = await fixture(t);
  f.el('decryptExternalBtn').click(); await f.idle(); current(f, 2);
  assert.equal(f.step(1).disabled, true);
  assert.equal(f.el('selectedSavePanel').hidden, true);
  f.panel(2).querySelector('[data-go="1"]').click(); current(f, 0);
  f.step(1).click(); current(f, 0);
  f.step(2).click(); current(f, 2);
  f.el('closeWorkspaceBtn').click(); await f.idle(); current(f, 0);
  assert.equal(f.step(1).disabled, true); assert.equal(f.step(2).disabled, true);
  assert.deepEqual(f.errors, []);
});

test('removing the selected save during inventory refresh returns an empty Select step to Browse', async t => {
  const f = await fixture(t);
  f.document.querySelector('#cmpLibraryTree .cmp-file-open').click(); current(f, 1);
  f.window.saveTransfer.localSaves = async () => ({ entries: [], warnings: [] });
  f.document.dispatchEvent(new f.window.Event('local-save-replaced'));
  await until(() => f.el('selectedSavePanel').hidden);
  current(f, 0);
  assert.equal(f.step(1).disabled, true);
  assert.deepEqual(f.errors, []);
});

test('Classic and Chill preserve the chosen workflow step and do not reopen the editor on skin changes', async t => {
  const f = await fixture(t);
  for (const name of ['classic', 'chill']) {
    f.el('uiLayout').value = name; f.el('uiLayout').dispatchEvent(new f.window.Event('change'));
    await until(() => f.document.body.dataset.skin === name);
    current(f, 0);
    const tree = name === 'classic' ? 'classicLibraryTree' : 'cmpLibraryTree';
    f.document.querySelector(`#${tree} .cmp-file-open`).click(); current(f, 1);
    f.el('mySaveDecryptBtn').click(); await f.idle(); current(f, 2);
    f.panel(2).querySelector('[data-go="1"]').click(); current(f, 1);
    f.el('closeWorkspaceBtn').click(); await f.idle(); current(f, 1);
    f.panel(1).querySelector('[data-go="0"]').click(); current(f, 0);
  }
  assert.deepEqual(f.errors, []);
});

test('Classic Actions lock and close when a console session starts, then unlock after it finishes', async t => {
  const f = await fixture(t);
  f.el('uiLayout').value = 'classic'; f.el('uiLayout').dispatchEvent(new f.window.Event('change'));
  await until(() => f.document.body.dataset.layout === 'classic');
  const trigger = f.document.querySelector('#classicLibraryTree .cmp-tree-actions');
  trigger.click();
  assert.ok(f.document.querySelector('.cmp-context'));
  f.window.cmpFixture.emit({ type: 'ready', users: [], message: 'Console session ready' });
  assert.equal(trigger.disabled, true);
  assert.equal(f.document.querySelector('.cmp-context'), null);
  f.window.cmpFixture.emit({ type: 'done', message: 'Console session finished' });
  await until(() => !trigger.disabled);
  trigger.click();
  const select = [...f.document.querySelectorAll('.cmp-context button')].find(button => button.textContent === 'Select save');
  assert.equal(select.disabled, false);
  select.click(); current(f, 1);
  assert.deepEqual(f.errors, []);
});

test('repeated search and control refreshes reuse fixed wizard nodes and preserve focus', async t => {
  const f = await fixture(t), library = f.el('libraryPage');
  let scans = 0;
  const query = library.querySelectorAll.bind(library);
  library.querySelectorAll = selector => { scans++; return query(selector); };
  const search = f.el('mySavesSearch'); search.focus();
  search.value = 'Adventure'; search.dispatchEvent(new f.window.Event('input'));
  f.document.dispatchEvent(new f.window.Event('transfer-state-changed'));
  assert.equal(scans, 0, 'Fixed navigation must not query the save-list subtree again');
  assert.equal(f.document.activeElement, search);
  current(f, 0);
  assert.equal(f.step(1).disabled, true); assert.equal(f.step(2).disabled, true);
  assert.deepEqual(f.errors, []);
});
