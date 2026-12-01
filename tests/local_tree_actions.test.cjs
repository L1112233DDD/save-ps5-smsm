const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { createTree, createController } = require('../electron/cmp_skin.js');
const { library } = require('../electron/tree_bridge.js');

const actions = [['Select save', null], ['Decrypt & edit', 'mySaveDecryptBtn'], ['Upload to PS5', 'uploadSaveBtn'],
  ['Decrypt and export', 'decryptExportBtn'], ['Export', 'mySaveExportBtn'], ['Replace', 'mySaveImportBtn'], ['Resign', 'mySaveResignBtn']];

// Function = Actions Fixture
function fixture(t, mode = 'classic') {
  const dom = new JSDOM('<button id="outside">Outside</button><select id="cmpUserSelect"></select><div id="cmpRemoteTree"></div><div id="cmpUploadTree"></div><div id="cmpLibraryTree"></div><div id="cmpConnection"></div><div id="classicLibraryTree"></div>');
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const tree = mode === 'cmp' ? createController(document, { remoteSelection: () => [], toggleRemote() {}, download() {} })
    : createTree(document.getElementById('classicLibraryTree'));
  const layout = mode === 'cmp' ? tree : { setLibrary: options => tree.render(options) };
  if (mode === 'cmp') { tree.applyLayout(true); tree.setPage('library'); }
  const root = document.getElementById(mode === 'cmp' ? 'cmpLibraryTree' : 'classicLibraryTree');
  const entry = { id: 1, owner: 'aaaabbbb', title: 'PPSA12345' };
  let saves = [{ entry, file: { file: 'sdimg_DATA', path: '/save/sdimg_DATA', size: 5 } }];
  let busy = false, disabled = null;
  const selected = [], dispatched = [];
  const adapter = library({ layout, isBusy: () => busy, onOpen: save => selected.push(save),
    getActions: save => actions.map(([label, id]) => ({ id, label, disabled: id === disabled && disabled !== null,
      run: () => dispatched.push({ id, save }) })) });
  const render = () => adapter.render({ saves, users: [], filter: '', busy, selected: null });
  render();
  return { dom, document, root, tree, selected, dispatched, render,
    button: () => root.querySelector('.cmp-tree-actions'),
    file: () => root.querySelector('.cmp-file-open'),
    setSaves: value => { saves = value; }, saves: () => saves,
    setBusy: value => { busy = value; if (mode === 'cmp') tree.setLibraryBusy(value); else tree.setBusy(value); },
    disable: id => { disabled = id; },
  };
}

for (const mode of ['classic', 'cmp']) {
  test(`${mode} local Actions and right-click menus expose the same full shared action list`, t => {
    const f = fixture(t, mode), { document, root, dom } = f;
    assert.deepEqual([...root.querySelectorAll('.cmp-file .cmp-tree-action')].map(button => button.textContent), ['Actions ▾']);
    f.file().click();
    assert.equal(f.selected.length, 1);
    f.button().click();
    const popup = document.querySelector('.cmp-context');
    assert.equal(popup.parentElement, document.body);
    assert.equal(f.button().getAttribute('aria-haspopup'), 'menu');
    assert.equal(f.button().getAttribute('aria-expanded'), 'true');
    assert.equal(f.button().getAttribute('aria-controls'), popup.id);
    const labels = [...popup.querySelectorAll('button')].map(button => button.textContent);
    assert.deepEqual(labels, actions.map(([label]) => label));
    popup.querySelectorAll('button')[3].click();
    assert.deepEqual(f.dispatched.map(item => item.id), ['decryptExportBtn']);
    assert.equal(f.selected.length, 1, 'The provider owns action selection; the bridge must not select twice.');
    assert.equal(f.button().getAttribute('aria-expanded'), 'false');
    f.file().dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 40 }));
    assert.deepEqual([...document.querySelectorAll('.cmp-context button')].map(button => button.textContent), labels);
  });
}

test('Actions toggles closed on a second pointer click and outside clicks keep their focus', t => {
  const f = fixture(t), { document, dom } = f;
  const button = f.button();
  button.click();
  button.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })); button.click();
  assert.equal(document.querySelector('.cmp-context'), null);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  button.click();
  const outside = document.getElementById('outside'); outside.focus();
  outside.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
  assert.equal(document.querySelector('.cmp-context'), null);
  assert.equal(document.activeElement, outside);
});

test('Actions keyboard controls skip disabled items and return focus without scrolling', t => {
  const f = fixture(t), { document, dom, root } = f;
  f.disable('mySaveDecryptBtn'); root.scrollTop = 90;
  const button = f.button(); button.focus();
  button.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  const items = [...document.querySelectorAll('.cmp-context button')];
  assert.equal(document.activeElement, items[0]);
  assert.equal(items[1].disabled, true);
  items[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, items[2]);
  document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, items.at(-1));
  document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, items[0]);
  const escape = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(document.querySelector('.cmp-context'), null);
  assert.equal(document.activeElement, button);
  assert.equal(root.scrollTop, 90);
  button.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
  assert.equal(document.activeElement.textContent, 'Resign');
  const tab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, false);
  assert.equal(document.querySelector('.cmp-context'), null);
  assert.equal(document.activeElement, button);
});

test('Actions closes on refresh or busy and detached menu items cannot run stale or disabled actions', t => {
  const f = fixture(t), { document } = f;
  const old = f.saves()[0];
  f.button().click();
  const stale = [...document.querySelectorAll('.cmp-context button')].find(button => button.textContent === 'Replace');
  const updated = { entry: { ...old.entry }, file: { ...old.file, size: 10 } };
  f.setSaves([updated]); f.render();
  assert.equal(document.querySelector('.cmp-context'), null);
  stale.click();
  assert.equal(f.dispatched.length, 0);
  f.button().click();
  [...document.querySelectorAll('.cmp-context button')].find(button => button.textContent === 'Replace').click();
  assert.equal(f.dispatched[0].save, updated);
  f.button().click();
  const disabled = [...document.querySelectorAll('.cmp-context button')].find(button => button.textContent === 'Replace');
  f.disable('mySaveImportBtn'); disabled.click();
  assert.equal(f.dispatched.length, 1);
  f.button().click(); f.render();
  assert.equal(document.querySelector('.cmp-context'), null, 'Even an unchanged refresh closes the old menu.');
  f.button().click();
  const held = document.querySelector('.cmp-context button');
  f.setBusy(true);
  assert.equal(document.querySelector('.cmp-context'), null);
  assert.equal(f.button().disabled, true);
  held.click(); assert.equal(f.dispatched.length, 1);
  f.setBusy(false); f.button().click();
  const removed = document.querySelector('.cmp-context button');
  f.setSaves([]); f.render(); removed.click();
  assert.equal(f.dispatched.length, 1);
});

test('closed Actions menu callbacks cannot dispatch or close a newer menu', t => {
  const f = fixture(t), { document, dom } = f;
  f.button().click();
  const closed = document.querySelector('.cmp-context'), oldAction = closed.querySelector('button');
  f.button().click(); f.button().click();
  const current = document.querySelector('.cmp-context'), focused = document.activeElement;
  oldAction.click();
  oldAction.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
  oldAction.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(document.querySelector('.cmp-context'), current);
  assert.equal(document.activeElement, focused);
  assert.equal(f.button().getAttribute('aria-expanded'), 'true');
  assert.equal(f.dispatched.length, 0);
  current.querySelector('button').click();
  assert.equal(f.dispatched.length, 1);
  assert.equal(document.querySelector('.cmp-context'), null);
});

test('Actions anchors its body menu to the button and keeps the menu inside the viewport', t => {
  const f = fixture(t), { document, dom } = f;
  f.button().getBoundingClientRect = () => ({ left: 1000, bottom: 750 });
  const bounds = dom.window.HTMLElement.prototype.getBoundingClientRect;
  t.mock.method(dom.window.HTMLElement.prototype, 'getBoundingClientRect', function () {
    return this.classList.contains('cmp-context') ? { width: 240, height: 300 } : bounds.call(this);
  });
  f.button().click();
  const menu = document.querySelector('.cmp-context');
  assert.equal(menu.style.left, `${dom.window.innerWidth - 248}px`);
  assert.equal(menu.style.top, `${dom.window.innerHeight - 308}px`);
});

test('non-local trees keep their existing inline controls', t => {
  const f = fixture(t), { root, tree } = f;
  tree.render({ entries: [f.saves()[0].entry], files: () => [f.saves()[0].file],
    fileActions: () => [{ id: 'mySaveExportBtn', label: 'Export', run() {} }, { id: 'mySaveImportBtn', label: 'Replace', run() {} }] });
  assert.equal(root.querySelector('.cmp-tree-actions'), null);
  assert.deepEqual([...root.querySelectorAll('.cmp-file .cmp-tree-action')].map(button => button.textContent), ['Export', 'Replace']);
});
