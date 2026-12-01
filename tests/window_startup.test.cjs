const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createStartup } = require('../electron/window_startup.cjs');

const pageUrl = 'file:///app/electron/index.html';

// Function = Startup Fixture
function fixture(t, options = {}) {
  const window = new EventEmitter(), ipcMain = new EventEmitter(), contents = new EventEmitter();
  let shown = 0, destroyed = false, visible = false, scheduled, cleared = 0, unreferenced = 0;
  const warnings = [], calls = [];
  const timer = { unref() { unreferenced++; } };
  contents.mainFrame = { url: pageUrl + '?language=en' };
  window.webContents = contents;
  window.isDestroyed = () => destroyed;
  window.isVisible = () => visible;
  window.show = () => { shown++; visible = true; calls.push('show'); };
  contents.isDestroyed = () => destroyed;
  contents.setBackgroundThrottling = value => calls.push(`throttle:${value}`);
  const gate = createStartup(window, {
    ipcMain, pageUrl, onWarning: message => warnings.push(message),
    setTimer(callback, milliseconds) { scheduled = { callback, milliseconds }; return timer; },
    clearTimer(value) { assert.equal(value, timer); cleared++; },
    ...options,
  });
  t.after(gate.dispose);
  return {
    window, contents, ipcMain, gate, warnings, calls,
    shown: () => shown, cleared: () => cleared, unreferenced: () => unreferenced,
    timer: () => scheduled,
    ready(event = { sender: contents, senderFrame: contents.mainFrame }) { ipcMain.emit('app:appearance-ready', event); },
    paint() { window.emit('ready-to-show'); },
    destroy() { destroyed = true; window.emit('closed'); },
    hide() { visible = false; },
    makeVisible() { visible = true; },
  };
}

test('a first Classic paint does not reveal the window before the saved skin is ready', t => {
  const f = fixture(t);
  f.paint();
  assert.equal(f.shown(), 0);
  f.ready();
  assert.equal(f.shown(), 1);
  assert.deepEqual(f.warnings, []);
  assert.equal(f.cleared(), 1);
  assert.equal(f.ipcMain.listenerCount('app:appearance-ready'), 0);
});

test('a fast saved skin waits until the renderer has painted', t => {
  const f = fixture(t);
  f.ready();
  assert.equal(f.shown(), 0);
  f.paint();
  assert.equal(f.shown(), 1);
});

test('only the actual app main frame can finish startup', t => {
  const f = fixture(t);
  f.paint();
  for (const event of [
    { sender: {}, senderFrame: f.contents.mainFrame },
    { sender: f.contents, senderFrame: { ...f.contents.mainFrame } },
    { sender: f.contents, senderFrame: null },
  ]) f.ready(event);
  for (const url of ['https://example.invalid/index.html', pageUrl + '.other', 'file:///other/index.html']) {
    f.contents.mainFrame.url = url;
    f.ready();
  }
  assert.equal(f.shown(), 0);
  f.contents.mainFrame.url = pageUrl + '?language=zh-CN#settings';
  f.ready();
  assert.equal(f.shown(), 1);
});

test('startup cannot re-show a window the user later hides or minimizes', t => {
  const f = fixture(t);
  f.paint(); f.ready(); f.hide();
  f.ready(); f.paint(); f.timer().callback(); f.gate.fail('late failure');
  assert.equal(f.shown(), 1);
  assert.deepEqual(f.warnings, []);
});

test('background throttling resumes once after showing, including the fallback path', t => {
  for (const fallback of [false, true]) {
    const f = fixture(t);
    assert.deepEqual(f.calls, []);
    if (fallback) f.gate.fail('Skin loading failed');
    else { f.paint(); f.ready(); }
    assert.deepEqual(f.calls, ['show', 'throttle:true']);
    f.gate.fail('late failure'); f.paint(); f.ready(); f.timer().callback();
    assert.deepEqual(f.calls, ['show', 'throttle:true']);
  }
});

test('the bounded fallback shows the app when appearance loading never finishes', t => {
  const f = fixture(t);
  assert.equal(f.timer().milliseconds, 10000);
  assert.equal(f.unreferenced(), 1);
  f.timer().callback();
  assert.equal(f.shown(), 1);
  assert.match(f.warnings[0], /too long/);
  assert.equal(f.contents.listenerCount('did-fail-load'), 0);
  assert.equal(f.contents.listenerCount('render-process-gone'), 0);
  assert.equal(f.window.listenerCount('ready-to-show'), 0);
});

test('only a genuine main-page load failure releases the fallback', t => {
  const f = fixture(t);
  f.contents.emit('did-fail-load', {}, -6, 'Subframe missing', '', false);
  f.contents.emit('did-fail-load', {}, -3, 'Navigation aborted', '', true);
  assert.equal(f.shown(), 0);
  f.contents.emit('did-fail-load', {}, -6, 'Main page missing', '', true);
  assert.equal(f.shown(), 1);
  assert.match(f.warnings[0], /Main page missing/);
});

test('a crashed renderer cannot keep the app hidden', t => {
  const f = fixture(t);
  f.contents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(f.shown(), 1);
  assert.match(f.warnings[0], /stopped/);
});

test('settings initialization failure can explicitly release startup once', t => {
  const f = fixture(t);
  assert.equal(f.gate.fail('Settings could not be read'), true);
  assert.equal(f.gate.fail('Second failure'), false);
  assert.equal(f.shown(), 1);
  assert.deepEqual(f.warnings, ['Settings could not be read']);
});

test('closing or disposing before readiness removes all startup work', t => {
  for (const method of ['destroy', 'dispose']) {
    const f = fixture(t);
    if (method === 'destroy') f.destroy(); else f.gate.dispose();
    f.paint(); f.ready(); f.timer().callback(); f.gate.fail('late failure');
    assert.equal(f.shown(), 0);
    assert.equal(f.ipcMain.listenerCount('app:appearance-ready'), 0);
    assert.equal(f.cleared(), 1);
  }
});

test('fallback diagnostics cannot prevent the window from appearing', t => {
  const f = fixture(t, { onWarning() { throw new Error('logging unavailable'); } });
  f.timer().callback();
  assert.equal(f.shown(), 1);
});

test('startup does not refocus a window that is already visible', t => {
  const f = fixture(t);
  f.makeVisible();
  f.paint(); f.ready();
  assert.equal(f.shown(), 0);
});

test('the preload exposes only a no-argument appearance notification', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const exposed = {}, sent = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../electron/preload.cjs'), 'utf8'), {
    process, require(name) {
      assert.equal(name, 'electron');
      return { contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } },
        ipcRenderer: { send: (...args) => sent.push(args) } };
    },
  });
  exposed.saveTransfer.appearanceReady('ignored');
  assert.deepEqual(sent, [['app:appearance-ready']]);
});
