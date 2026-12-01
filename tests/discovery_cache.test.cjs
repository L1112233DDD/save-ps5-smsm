const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

const mainPath = path.join(__dirname, '../electron/main.cjs');
const originalRequire = createRequire(mainPath);
const tick = () => new Promise(resolve => setImmediate(resolve));
const consoles = [{ hostId: 'aabbccddeeff', host: '192.0.2.42', name: 'Fixture PS5', firmware: '13.60', type: 'PS5' }];

// Function Discovery Fixture
function fixture(t, recordConsoleNames) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'garlic-discovery-cache-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const handlers = new Map(), children = [], events = [];
  const context = vm.createContext({
    require(name) {
      if (name === 'electron') return { app: { getPath: () => root, whenReady: () => ({ then() {} }), on() {} },
        ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, dialog: {}, shell: {} };
      if (name === 'node:child_process') return { spawn() {
        const child = new EventEmitter();
        child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
        children.push(child); return child;
      } };
      if (name === './console_names.cjs') return { recordConsoleNames };
      if (name === './local_pc.cjs') return { LocalPcStore: class {} };
      if (name === './local_helper.cjs') return { LocalHelper: class {} };
      if (name === './paths.cjs') return { resourceRoot: root, localWorkerElf: '/helper.elf', workDir: root, pythonBin: () => 'fixture-python' };
      if (name === './config.cjs') return { loadSettings() {}, saveSettings() {} };
      if (name === './titles.cjs') return { titleName: title => title };
      return originalRequire(name);
    },
    __dirname: path.dirname(mainPath), process, Buffer, console, setTimeout, clearTimeout,
  });
  vm.runInContext(fs.readFileSync(mainPath, 'utf8'), context, { filename: mainPath });
  context.appWindow = { isDestroyed: () => false, webContents: { isDestroyed: () => false,
    send(channel, event) { events.push({ channel, ...event }); } } };
  vm.runInContext('window = appWindow', context);
  const options = { output: root, targetHost: '192.0.2.42' };
  return { root, options, events, discover(extra = {}) {
    const pending = handlers.get('transfer:discover')({}, { ...options, ...extra });
    const child = children.at(-1);
    return { pending, reply(value = { consoles }, code = 0) {
      child.stdout.emit('data', typeof value === 'string' ? value : JSON.stringify(value));
      child.emit('close', code);
    }, child };
  } };
}

test('discovery waits for the console-name update and preserves original console identities', async t => {
  let release;
  const writes = [];
  const f = fixture(t, (root, entries) => {
    writes.push({ root, entries });
    return new Promise(resolve => { release = resolve; });
  });
  const { pending, reply } = f.discover({ hostId: ' AABBCCDDEEFF ', profileId: 'old-profile', profileRoot: f.root });
  let finished = false;
  pending.then(() => { finished = true; });
  reply();
  await tick();
  assert.equal(finished, false);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].root, f.root);
  assert.deepEqual(JSON.parse(JSON.stringify(writes[0].entries)), [{ ...consoles[0], profileId: 'old-profile' }]);
  release(true);
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), consoles);
  assert.equal(f.events.length, 0);
});

test('a Windows EPERM cache rejection logs a warning and still returns discovered consoles', async t => {
  const failure = Object.assign(new Error('EPERM: cache destination is locked'), { code: 'EPERM' });
  const f = fixture(t, async () => { throw failure; });
  const { pending, reply } = f.discover();
  reply();
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), consoles);
  assert.ok(f.events.some(event => event.type === 'log' && /EPERM.*cache|cache.*EPERM/i.test(event.message)),
    'Discovery should explain the nonfatal cache failure in the activity log');
});

test('a synchronous cache failure also leaves discovery results available', async t => {
  const f = fixture(t, () => { throw new Error('cache access denied'); });
  const { pending, reply } = f.discover();
  reply();
  assert.deepEqual(JSON.parse(JSON.stringify(await pending)), consoles);
  assert.ok(f.events.some(event => event.type === 'log' && /cache access denied/.test(event.message)));
});

test('invalid discovery replies still fail without writing console names', async t => {
  const f = fixture(t, () => assert.fail('Invalid discovery data must not enter the cache'));
  const { pending, reply } = f.discover();
  reply('not JSON');
  await assert.rejects(pending, /JSON|Unexpected token/);
  assert.equal(f.events.length, 0);
});

test('a failed discovery helper still rejects without writing console names', async t => {
  const f = fixture(t, () => assert.fail('Failed discovery must not write the cache'));
  const { pending, reply } = f.discover();
  reply('network unavailable', 1);
  await assert.rejects(pending, /network unavailable/);
  assert.equal(f.events.length, 0);
});

test('a discovery process launch error still rejects', async t => {
  const f = fixture(t, () => assert.fail('Failed discovery must not write the cache'));
  const { pending, child } = f.discover();
  child.emit('error', new Error('Python could not start'));
  await assert.rejects(pending, /Python could not start/);
});
