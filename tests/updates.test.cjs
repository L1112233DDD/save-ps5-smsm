const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { checkForUpdates, compareVersions, isUpdateUrl } = require('../electron/updates.cjs');

function release(tag = 'v0.4.8') {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: tag,
      html_url: `https://github.com/earthonion/GarlicTransfer/releases/tag/${tag}`,
      draft: false,
      prerelease: false,
    }),
  };
}

test('version comparison handles stable and prerelease versions', () => {
  assert.equal(compareVersions('0.4.7', '0.4.7'), 0);
  assert.equal(compareVersions('0.4.7', '0.4.8'), -1);
  assert.equal(compareVersions('0.5.0', '0.4.8'), 1);
  assert.equal(compareVersions('0.4.8-beta.1', '0.4.8'), -1);
  assert.equal(compareVersions('0.4.8', '0.4.8-beta.1'), 1);
});

test('update check reports a newer stable release', async () => {
  const result = await checkForUpdates('0.4.7', { fetchImpl: async () => release() });
  assert.equal(result.updateAvailable, true);
  assert.equal(result.latestVersion, '0.4.8');
  assert.equal(result.downloadUrl, 'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.8');
});

test('update check reports when the app is current', async () => {
  const result = await checkForUpdates('v0.4.8', { fetchImpl: async () => release() });
  assert.equal(result.updateAvailable, false);
});

test('default update transport passes the configured proxy and preserves release matching', async () => {
  const filename = path.join(__dirname, '../electron/updates.cjs');
  const requireUpdate = createRequire(filename), loaded = { exports: {} }, calls = [];
  const response = release('v0.4.15'), data = await response.json();
  const selected = asset('GarlicTransfer-0.4.15-win-arm64.exe');
  const notes = '## Changes\n* Proxy-aware update checks';
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: loaded, URL, AbortSignal, process,
    require(name) {
      if (name === './proxy.cjs') return { fetchRemote: async (...args) => {
        calls.push(args);
        return { ...response, json: async () => ({ ...data, body: notes,
          assets: [asset('GarlicTransfer-0.4.15-win-x64.exe'), selected] }) };
      } };
      return requireUpdate(name);
    },
  }, { filename });
  const options = { proxyUrl: 'socks5://[::1]:1080', platform: 'win32', arch: 'arm64' };
  const result = await loaded.exports.checkForUpdates('0.4.14', options);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://api.github.com/repos/earthonion/GarlicTransfer/releases/latest');
  assert.equal(calls[0][2], options.proxyUrl);
  assert.equal(calls[0][1].headers.Accept, 'application/vnd.github+json');
  assert.ok(calls[0][1].signal instanceof AbortSignal);
  assert.deepEqual(options, { proxyUrl: 'socks5://[::1]:1080', platform: 'win32', arch: 'arm64' });
  assert.equal(result.updateAvailable, true);
  assert.equal(result.downloadUrl, selected.browser_download_url);
  assert.equal(result.assetName, selected.name);
  assert.equal(result.systemLabel, 'Windows ARM64');
  assert.equal(result.releaseNotes, notes);
});

test('release notes come from the same stable release as its version and download', async () => {
  const notes = "## What's Changed\n* Native download matching\n<img src=x onerror=alert(1)>";
  const result = await systemUpdate('win32', 'x64', [asset('GarlicTransfer.Setup.0.4.15.exe')], { body: notes });
  assert.equal(result.latestVersion, '0.4.15');
  assert.equal(result.releaseNotes, notes);
  assert.equal(result.assetName, 'GarlicTransfer.Setup.0.4.15.exe');
});

test('missing or malformed release notes do not prevent an update check', async () => {
  for (const body of [undefined, null, {}, 123]) {
    const result = await systemUpdate('win32', 'x64', [], { body });
    assert.equal(result.updateAvailable, true);
    assert.equal(result.releaseNotes, '');
  }
});

test('update check rejects HTTP and release payload errors', async () => {
  await assert.rejects(checkForUpdates('0.4.7', { fetchImpl: async () => ({ ok: false, status: 503 }) }), /HTTP 503/);
  await assert.rejects(checkForUpdates('0.4.7', {
    fetchImpl: async () => ({ ...release(), json: async () => ({ tag_name: 'bad' }) }),
  }), /invalid release/);
  await assert.rejects(checkForUpdates('not-a-version', { fetchImpl: async () => release() }), /Invalid application version/);
});

// Function = Download Fixture
function asset(name, url) {
  return { name, browser_download_url: url || `https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.15/${encodeURIComponent(name)}` };
}

async function systemUpdate(platform, arch, assets, extra = {}) {
  const response = release('v0.4.15'), data = await response.json();
  return checkForUpdates('0.4.14', { platform, arch,
    fetchImpl: async () => ({ ...response, json: async () => ({ ...data, assets, ...extra }) }) });
}

test('official release assets select the matching Windows, Linux and universal macOS download', async () => {
  const assets = [asset('garlic-transfer_0.4.15_amd64.deb'), asset('GarlicTransfer-0.4.15-universal.dmg'),
    asset('GarlicTransfer-0.4.15.AppImage'), asset('GarlicTransfer.Setup.0.4.15.exe'), asset('GarlicTransfer.Setup.0.4.15.exe.blockmap')];
  for (const [platform, arch, expected, label] of [
    ['win32', 'x64', 'GarlicTransfer.Setup.0.4.15.exe', 'Windows x64'],
    ['linux', 'amd64', 'GarlicTransfer-0.4.15.AppImage', 'Linux x64'],
    ['darwin', 'x64', 'GarlicTransfer-0.4.15-universal.dmg', 'macOS x64'],
    ['darwin', 'arm64', 'GarlicTransfer-0.4.15-universal.dmg', 'macOS ARM64'],
  ]) {
    const result = await systemUpdate(platform, arch, assets);
    assert.equal(result.assetName, expected);
    assert.equal(result.downloadUrl, asset(expected).browser_download_url);
    assert.equal(result.releaseUrl, 'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15');
    assert.equal(result.systemLabel, label);
    assert.equal(result.downloadMatched, true);
  }
});

test('architecture-specific builds beat universal builds without confusing x86, x64 and ARM64', async () => {
  const assets = [asset('GarlicTransfer-0.4.15-universal.dmg'), asset('GarlicTransfer-0.4.15-arm64.dmg'),
    asset('GarlicTransfer-0.4.15-x86_64.dmg'), asset('GarlicTransfer-0.4.15-win-x64.exe'),
    asset('GarlicTransfer-0.4.15-win-aarch64.exe'), asset('GarlicTransfer-0.4.15-win-ia32.exe'),
    asset('GarlicTransfer-0.4.15-linux-aarch64.AppImage')];
  for (const [platform, arch, expected] of [
    ['darwin', 'arm64', 'GarlicTransfer-0.4.15-arm64.dmg'],
    ['darwin', 'x64', 'GarlicTransfer-0.4.15-x86_64.dmg'],
    ['win32', 'arm64', 'GarlicTransfer-0.4.15-win-aarch64.exe'],
    ['win32', 'ia32', 'GarlicTransfer-0.4.15-win-ia32.exe'],
    ['win32', 'x64', 'GarlicTransfer-0.4.15-win-x64.exe'],
    ['linux', 'aarch64', 'GarlicTransfer-0.4.15-linux-aarch64.AppImage'],
  ]) assert.equal((await systemUpdate(platform, arch, assets)).assetName, expected);
});

test('unavailable or ambiguous architecture builds fall back to the release page', async () => {
  const assets = [asset('GarlicTransfer.Setup.0.4.15.exe'), asset('GarlicTransfer-0.4.15.AppImage'),
    asset('GarlicTransfer-0.4.15-win-x64-arm64.exe')];
  for (const [platform, arch] of [['win32', 'arm64'], ['win32', 'ia32'], ['linux', 'arm64'], ['linux', 'riscv64'], ['freebsd', 'x64']]) {
    const result = await systemUpdate(platform, arch, assets);
    assert.equal(result.downloadMatched, false);
    assert.equal(result.assetName, '');
    assert.equal(result.downloadUrl, result.releaseUrl);
  }
  assert.equal((await systemUpdate('linux', 'x64', [asset('garlic-transfer_0.4.15_amd64.deb')])).downloadMatched, false,
    'An unknown Linux distribution must not receive a distribution-specific package');
});

test('update asset selection ignores metadata, source archives, other tags and untrusted URLs', async () => {
  const assets = [asset('GarlicTransfer-win-x64-source.zip'), asset('GarlicTransfer-win-x64.exe.sha256'),
    asset('GarlicTransfer-win-x64.exe.blockmap'), asset('GarlicTransfer-win-x64.exe', 'https://evil.example/setup.exe'),
    asset('GarlicTransfer-win-x64.exe', 'https://github.com/other/repo/releases/download/v0.4.15/GarlicTransfer-win-x64.exe'),
    asset('GarlicTransfer-win-x64.exe', 'https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.14/GarlicTransfer-win-x64.exe'),
    asset('GarlicTransfer-win-x64.exe', 'https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.15/other.exe'),
    asset('GarlicTransfer-win-x64.exe', 'https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.15/GarlicTransfer-win-x64.exe?redirect=evil'),
    asset('GarlicTransfer-mac-x64.exe')];
  assert.equal((await systemUpdate('win32', 'x64', assets)).downloadMatched, false);
  assert.equal((await systemUpdate('win32', 'x64', null)).downloadMatched, false);
});

test('old installers and replacement-resource archives never win over a full current build', async () => {
  const excluded = [asset('GarlicTransfer-0.4.14-win-x64.exe'), asset('GarlicTransfer-0.4.15-win-x64-Resources.zip'),
    asset('GarlicTransfer-0.4.15-win-x64-patch.zip'), asset('GarlicTransfer-0.4.15-win-x64-update.zip')];
  assert.equal((await systemUpdate('win32', 'x64', excluded)).downloadMatched, false);
  const current = asset('GarlicTransfer-0.4.15-win-x64.exe');
  assert.equal((await systemUpdate('win32', 'x64', [...excluded, current])).downloadUrl, current.browser_download_url);
});

test('default architecture uses the OS-reported machine rather than an emulated process architecture', async t => {
  t.mock.method(os, 'machine', () => 'aarch64');
  const response = release('v0.4.15'), data = await response.json();
  const extension = { win32: 'exe', linux: 'AppImage', darwin: 'dmg' }[process.platform];
  if (!extension) return t.skip('No installer fixture for this platform');
  const name = `GarlicTransfer-0.4.15-arm64.${extension}`;
  const result = await checkForUpdates('0.4.14', { fetchImpl: async () => ({ ...response, json: async () => ({ ...data, assets: [asset(name)] }) }) });
  assert.equal(result.assetName, name);
  assert.match(result.systemLabel, /ARM64$/);
});

test('update URLs accept only official release pages and asset paths with no redirects or credentials', async () => {
  for (const value of [
    'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15',
    'https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.15/GarlicTransfer.Setup.0.4.15.exe',
  ]) assert.equal(isUpdateUrl(value), true, value);
  for (const value of [null, 'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15/extra',
    'https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.15',
    'https://github.com@evil.example/earthonion/GarlicTransfer/releases/tag/v0.4.15',
    'https://evil@github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15',
    'http://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15',
    'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15?redirect=evil',
    'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15#other',
    'https://github.com/earthonion/GarlicTransfer/releases/download/v0.4.15/..%2Fsetup.exe',
    ' https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.15']) assert.equal(isUpdateUrl(value), false, String(value));
  await assert.rejects(systemUpdate('win32', 'x64', [], { html_url: 'https://github.com/earthonion/GarlicTransfer/releases/tag/v0.4.14' }), /invalid release/);
});
