const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { normalizeProxyUrl, createProxyNetwork } = require('../electron/proxy.cjs');

test('proxy addresses normalize supported schemes and reject invalid rules and credentials', () => {
  assert.equal(normalizeProxyUrl(''), '');
  assert.equal(normalizeProxyUrl(' 127.0.0.1:7890 '), 'http://127.0.0.1:7890');
  assert.equal(normalizeProxyUrl('https://proxy.test/'), 'https://proxy.test:443');
  assert.equal(normalizeProxyUrl('socks5://[::1]:1080'), 'socks5://[::1]:1080');
  for (const value of ['ftp://proxy.test', 'http://proxy.test/path', 'http://proxy.test?q=1', 'http://proxy.test#x',
    'http://proxy.test:0', 'http://proxy.test:99999', 'http://proxy.test;DIRECT', 'http://proxy.test\noutput=bad', 'http://proxy.test\\path']) {
    assert.throws(() => normalizeProxyUrl(value), /proxy address/);
  }
  assert.throws(() => normalizeProxyUrl('http://user:secret@proxy.test:7890'), /username or password/);
});

test('proxy sessions are configured before requests and stay isolated when settings change', async () => {
  const sessions = [];
  const network = createProxyNetwork({
    fromPartition(partition, options) {
      const session = { partition, options, calls: [],
        async setProxy(config) { await Promise.resolve(); this.config = config; },
        async fetch(url, options) { assert.ok(this.config); this.calls.push({ url, options }); return this.config.proxyRules; },
      };
      sessions.push(session); return session;
    },
    fetchImpl: async () => 'direct',
  });
  assert.equal(await network.fetchRemote('https://server.test'), 'direct');
  const [first, second] = await Promise.all([
    network.fetchRemote('https://server.test', {}, '127.0.0.1:7890'),
    network.fetchRemote('https://server.test', {}, 'http://127.0.0.1:7890'),
  ]);
  assert.equal(first, second);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].config.mode, 'fixed_servers');
  assert.equal(sessions[0].config.proxyBypassRules, '<-loopback>');
  assert.equal(sessions[0].options.cache, false);
  assert.equal(await network.fetchRemote('https://server.test', {}, 'socks5://localhost:1080'), 'socks5://localhost:1080');
  assert.equal(sessions.length, 2);
  assert.notEqual(sessions[0].partition, sessions[1].partition);
  assert.equal(await network.fetchRemote('https://server.test'), 'direct');
});

test('proxy test requires a routed HTTP success and never sends installation credentials', async () => {
  let route = 'PROXY localhost:7890', status = 200, canceled = false, calls = 0;
  const network = createProxyNetwork({
    fromPartition: () => ({
      setProxy: async () => {}, resolveProxy: async () => route,
      async fetch(url, options) {
        calls++;
        assert.equal(url, 'https://server.test/');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.headers, undefined);
        assert.ok(options.signal);
        return { ok: status === 200, status, body: { cancel: async () => { canceled = true; } } };
      },
    }),
  });
  const options = { serverUrl: 'https://server.test', proxyUrl: 'localhost:7890' };
  assert.equal((await network.testProxy(options)).status, 200);
  assert.ok(canceled);
  route = 'DIRECT';
  await assert.rejects(network.testProxy(options), /did not use/);
  assert.equal(calls, 1);
  route = 'PROXY localhost:7890'; status = 503;
  await assert.rejects(network.testProxy(options), /HTTP 503/);
  await assert.rejects(network.testProxy({ ...options, proxyUrl: '' }), /before testing/);
  await assert.rejects(network.testProxy({ ...options, serverUrl: 'file:///test' }), /server URL/);
});

test('config persists, clears and preserves proxy settings and rejects invalid input before writing', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'garlic-proxy-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(__dirname, '../electron/config.cjs'), requireConfig = createRequire(file), module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { module, require(name) {
    if (name === 'electron') return { app: { isPackaged: true, getPath: () => root } };
    if (name === './paths.cjs') return { defaultDownloads: root };
    return requireConfig(name);
  } });
  const { loadSettings, saveSettings } = module.exports;
  assert.equal(loadSettings().proxyUrl, '');
  saveSettings({ ...loadSettings(), proxyUrl: '127.0.0.1:7890' });
  assert.equal(loadSettings().proxyUrl, 'http://127.0.0.1:7890');
  const settings = loadSettings(); delete settings.proxyUrl;
  saveSettings(settings);
  assert.equal(loadSettings().proxyUrl, 'http://127.0.0.1:7890');
  const before = fs.readFileSync(path.join(root, 'config.ini'), 'utf8');
  assert.throws(() => saveSettings({ ...loadSettings(), proxyUrl: 'bad\noutput=oops' }), /proxy address/);
  assert.equal(fs.readFileSync(path.join(root, 'config.ini'), 'utf8'), before);
  saveSettings({ ...loadSettings(), proxyUrl: '' });
  assert.equal(loadSettings().proxyUrl, '');
});
