const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { getNetworkStatus, openAdapterProperties, setNetworkProfile } = require('../electron/windows_network.cjs');

const host = '192.168.0.220';
const adapter = {
  interfaceIndex: 12, interfaceAlias: 'Réseau sans fil', profile: 'Public', ipv6Enabled: false,
  ipv6BindingAvailable: true, ipv6SystemDisabled: false, linkLocalAddress: '',
};
const guid = '897a5788-8aad-46ca-871a-9023ac28dd62';
const result = (status, extra = {}) => JSON.stringify({ ...status, profileName: "Home's Wi-Fi", interfaceGuid: guid, ...extra });
const decode = text => Buffer.from(text, 'base64').toString('utf16le');

// Function = Fresh Network
function freshNetwork() {
  const filename = require.resolve('../electron/windows_network.cjs');
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, require: createRequire(filename), __dirname: path.dirname(filename), process, Buffer,
  }, { filename });
  return module.exports;
}

// Function Windows Fixture
function windows(t, ...replies) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  const systemRoot = process.env.SystemRoot;
  process.env.SystemRoot = 'C:\\Windows';
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    if (systemRoot === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = systemRoot;
  });
  const commands = [], panels = [], children = [];
  t.mock.method(childProcess, 'execFile', (file, args, options, done) => {
    assert.equal(file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.equal(options.windowsHide, true);
    assert.ok(file.length + args.join(' ').length + 32 < 32767, 'Windows command line must fit its native limit');
    assert.deepEqual(Array.from(args.slice(0, -1)), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
    commands.push(args.at(-1));
    assert.ok(replies.length, 'unexpected command');
    const reply = replies.shift();
    if (typeof reply === 'number') done({ code: reply }, '', '');
    else done(null, reply, '');
  });
  t.mock.method(childProcess, 'spawn', (file, args, options) => {
    assert.equal(file, 'C:\\Windows\\System32\\control.exe');
    assert.deepEqual(args, [path.win32.join(process.env.SystemRoot, 'System32', 'ncpa.cpl')]);
    assert.equal(options.windowsHide, false);
    assert.equal(options.detached, true);
    assert.equal(options.stdio, 'ignore');
    assert.equal(options.timeout, undefined, 'The lifetime of a Windows settings window must not time out');
    panels.push({ file, args });
    assert.ok(replies.length, 'unexpected panel launch');
    const reply = replies.shift();
    const child = new EventEmitter();
    child.exitCode = null;
    child.unrefCalls = 0;
    child.unref = () => { child.unrefCalls++; };
    child.kill = () => assert.fail('Garlic must not terminate the Windows settings window');
    children.push(child);
    queueMicrotask(() => typeof reply === 'number'
      ? child.emit('error', Object.assign(new Error('Windows launch failed'), { code: reply }))
      : child.emit('spawn'));
    return child;
  });
  return { commands, panels, children };
}

test('reads the selected adapter with auditable commands and preserves localized names', async t => {
  const { commands, panels } = windows(t, result(adapter));
  assert.deepEqual(await getNetworkStatus(host), adapter);
  assert.equal(commands.length, 1);
  assert.match(commands[0], /-ConsoleAddress '192\.168\.0\.220'$/);
  assert.doesNotMatch(commands[0], /Start-Process|Enable-NetAdapterBinding|New-ItemProperty/);
  assert.deepEqual(panels, []);
});

test('repeated status checks reuse the script while querying each host and current adapter state', async t => {
  const { commands } = windows(t, result(adapter), result({ ...adapter, interfaceIndex: 33, ipv6Enabled: true }));
  const read = fs.readFileSync;
  let scriptReads = 0;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (path.basename(file) === 'windows_network.ps1') scriptReads++;
    return read(file, ...args);
  });
  const network = freshNetwork();
  assert.equal((await network.getNetworkStatus(host)).interfaceIndex, 12);
  const current = await network.getNetworkStatus('192.168.0.221');
  assert.equal(current.interfaceIndex, 33);
  assert.equal(current.ipv6Enabled, true);
  assert.equal(scriptReads, 1);
  assert.equal(commands.length, 2);
  assert.match(commands[0], /-ConsoleAddress '192\.168\.0\.220'$/);
  assert.match(commands[1], /-ConsoleAddress '192\.168\.0\.221'$/);
});

test('a blocked script read is retried on the next check and only successful text is cached', async t => {
  const { commands } = windows(t, result(adapter), result(adapter));
  const read = fs.readFileSync;
  let scriptReads = 0;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (path.basename(file) === 'windows_network.ps1' && ++scriptReads === 1) {
      throw Object.assign(new Error('Script read blocked'), { code: 'EACCES' });
    }
    return read(file, ...args);
  });
  const network = freshNetwork();
  await assert.rejects(network.getNetworkStatus(host), { code: 'EACCES' });
  assert.equal(commands.length, 0);
  assert.equal((await network.getNetworkStatus(host)).interfaceIndex, 12);
  assert.equal((await network.getNetworkStatus(host)).interfaceIndex, 12);
  assert.equal(scriptReads, 2);
  assert.equal(commands.length, 2);
});

test('rejects invalid hosts and indices before starting Windows tools', async t => {
  const { commands, panels } = windows(t);
  for (const input of [null, "127.0.0.1'; exit", '192.168.1.100/24', 'ps5.example', 'fe80::5']) {
    await assert.rejects(getNetworkStatus(input), /valid IPv4/);
    await assert.rejects(openAdapterProperties(input), /valid IPv4/);
  }
  for (const idx of ['12', 0, -1, 3.14, 0x100000000, null]) {
    await assert.rejects(openAdapterProperties(host, idx), /Refresh/);
  }
  assert.deepEqual(commands, []);
  assert.deepEqual(panels, []);
});

test('opens Windows Network Connections with the verified adapter name without elevation', async t => {
  const { commands, panels } = windows(t, result(adapter), '');
  assert.deepEqual(await openAdapterProperties(host, 12), { opened: 'connections', interfaceAlias: adapter.interfaceAlias });
  assert.equal(commands.length, 1);
  assert.equal(panels.length, 1);
  assert.doesNotMatch(commands[0], /Start-Process/);
});

test('a stale adapter index prevents opening settings for an old selection', async t => {
  const { panels } = windows(t, result(adapter));
  await assert.rejects(openAdapterProperties(host, 99), /adapter.*changed/);
  assert.deepEqual(panels, []);
});

test('opening the built-in adapter applet uses an absolute CPL path without PowerShell or a canonical-name lookup', async t => {
  const { commands, panels } = windows(t, '');
  assert.deepEqual(await openAdapterProperties(host), { opened: 'connections', interfaceAlias: '' });
  assert.deepEqual(commands, []);
  assert.deepEqual(panels, [{
    file: path.win32.join(process.env.SystemRoot, 'System32', 'control.exe'),
    args: [path.win32.join(process.env.SystemRoot, 'System32', 'ncpa.cpl')],
  }]);
});

test('a blocked read-only check still permits opening the general Windows panel', async t => {
  const { commands, panels } = windows(t, 1, '');
  assert.deepEqual(await openAdapterProperties(host, 12), { opened: 'connections', interfaceAlias: '' });
  assert.equal(commands.length, 1);
  assert.equal(panels.length, 1);
});

test('a Windows panel launch error gives a manual settings fallback', async t => {
  windows(t, 1);
  await assert.rejects(openAdapterProperties(host), /Open Windows network settings manually/);
});

test('a long-lived Windows settings process resolves its launch before the window exits', async t => {
  const { children } = windows(t, '');
  assert.deepEqual(await openAdapterProperties(host), { opened: 'connections', interfaceAlias: '' });
  assert.equal(children.length, 1);
  const child = children[0];
  assert.equal(child.exitCode, null, 'The process remains alive after accepting the launch');
  assert.equal(child.unrefCalls, 1);
  assert.equal(child.listenerCount('exit'), 0);
  assert.equal(child.listenerCount('close'), 0);
});

test('an error after launch acknowledgment is handled without revoking the accepted request', async t => {
  const { children } = windows(t, '');
  const result = await openAdapterProperties(host);
  assert.doesNotThrow(() => children[0].emit('error', new Error('later process error')));
  assert.deepEqual(result, { opened: 'connections', interfaceAlias: '' });
});

test('network profile changes validate category, route and managed profiles before elevation', async t => {
  const { commands } = windows(t, result(adapter), result({ ...adapter, profile: 'DomainAuthenticated' }), result(adapter));
  await assert.rejects(setNetworkProfile(host, 12, 'DomainAuthenticated'), /Public or Private/);
  await assert.rejects(setNetworkProfile(host, 99, 'Private'), /adapter.*changed/);
  await assert.rejects(setNetworkProfile(host, 12, 'Private'), /Windows manages/);
  assert.deepEqual(await setNetworkProfile(host, 12, 'Public'), adapter);
  assert.equal(commands.length, 3);
  assert.ok(commands.every(command => !command.includes('Start-Process')));
});

test('profile changes elevate for the exact adapter and network then verify the result', async t => {
  const changed = { ...adapter, profile: 'Private' };
  const { commands, panels } = windows(t, result(adapter), '', result(changed));
  assert.deepEqual(await setNetworkProfile(host, 12, 'Private'), changed);
  const payload = decode(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(commands[1])[1]);
  assert.match(payload, /-NetworkCategory 'Private' -ExpectedIndex 12/);
  assert.ok(payload.endsWith("-ExpectedGuid '" + guid + "' -ExpectedProfileName 'Home''s Wi-Fi'"));
  assert.equal(commands.length, 3);
  assert.deepEqual(panels, []);
});

test('profile changes distinguish cancellation, a changed profile and a policy denial', async t => {
  windows(t, result(adapter), 21, result(adapter), 26, result(adapter), 24, result(adapter), '', result(adapter));
  await assert.rejects(setNetworkProfile(host, 12, 'Private'), /approval was cancelled/);
  await assert.rejects(setNetworkProfile(host, 12, 'Private'), /profile changed/);
  await assert.rejects(setNetworkProfile(host, 12, 'Private'), /Windows manages/);
  await assert.rejects(setNetworkProfile(host, 12, 'Private'), /did not change/);
});

test('malformed adapter identities fail the status check without changing Windows settings', async t => {
  windows(t, result(adapter, { interfaceGuid: 'invalid' }));
  await assert.rejects(getNetworkStatus(host), /incomplete network adapter/);
});

// Function PowerShell Fixture
function powershell(t, action, options = '') {
  const script = fs.readFileSync(path.join(__dirname, '../electron/windows_network.ps1'), 'utf8');
  const executable = process.platform === 'win32'
    ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : 'pwsh';
  const mockNetwork = `
    function Find-NetRoute { [PSCustomObject]@{InterfaceIndex=12} }
    function Get-NetAdapter { [PSCustomObject]@{ifIndex=12;Name='Test';InterfaceGuid='${guid}'} }
    function Get-NetConnectionProfile {
      [PSCustomObject]@{NetworkCategory=$category;Name=$networkName}
      if ($extraProfile) { [PSCustomObject]@{NetworkCategory='Private';Name='Other network'} }
    }
    function Set-NetConnectionProfile {
      param($InputObject, $NetworkCategory, [switch]$Confirm)
      if ($InputObject.Name -ne 'Home' -or $NetworkCategory -ne 'Private' -or $Confirm) { throw 'Wrong profile' }
      [Console]::WriteLine('profile-set')
    }
    function Get-NetAdapterBinding { if (!$missingBinding) { [PSCustomObject]@{Name='Test';Enabled=$bindingOn;ComponentID='ms_tcpip6'} } }
    function Get-NetIPAddress { if ($bindingOn) { [PSCustomObject]@{IPAddress='fe80::abcd'} } }
    function Get-ItemProperty { [PSCustomObject]@{DisabledComponents=$mask} }
    function Enable-NetAdapterBinding { throw 'IPv6 must only be changed by the user in Windows' }
    function New-ItemProperty { throw 'IPv6 registry settings must not be written' }
  `;
  const command = `$bindingOn=$true;$missingBinding=$false;$mask=0;$category='Public';$networkName='Home';$extraProfile=$false;${options}
${mockNetwork}
& {
${script}
} -ConsoleAddress '${host}' ${action}`;
  const result = childProcess.spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (result.error?.code === 'ENOENT' && process.platform !== 'win32') {
    t.skip('PowerShell is unavailable');
    return null;
  }
  return result;
}

test('PowerShell only reports IPv6 binding and registry state without enabling or repairing it', t => {
  const read = powershell(t, '');
  if (!read) return;
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual(JSON.parse(read.stdout), { ...adapter, interfaceAlias: 'Test', interfaceGuid: guid,
    profileName: 'Home', ipv6Enabled: true, linkLocalAddress: 'fe80::abcd' });
  for (const [mask, disabled] of [[0, false], [16, true], [32, false], [255, true], [-1, true]]) {
    const read = powershell(t, '', `$mask=${mask};$bindingOn=$false`);
    assert.equal(read.status, 0, read.stderr);
    assert.equal(JSON.parse(read.stdout).ipv6SystemDisabled, disabled);
    assert.equal(JSON.parse(read.stdout).ipv6Enabled, false);
  }
  const missing = powershell(t, '', '$missingBinding=$true');
  assert.equal(missing.status, 0, missing.stderr);
  assert.equal(JSON.parse(missing.stdout).ipv6BindingAvailable, false);
  assert.notEqual(powershell(t, '-Enable').status, 0, 'The removed IPv6 modification action must not be accepted');
});

test('PowerShell guards profile changes against stale adapters, network names and managed profiles', t => {
  const action = `-NetworkCategory Private -ExpectedIndex 12 -ExpectedGuid '${guid}' -ExpectedProfileName Home`;
  const changed = powershell(t, action);
  if (!changed) return;
  assert.equal(changed.status, 0, changed.stderr);
  assert.equal(changed.stdout.trim(), 'profile-set');
  assert.equal(powershell(t, action, "$category='DomainAuthenticated'").status, 24);
  assert.equal(powershell(t, action, '$extraProfile=$true').status, 24);
  assert.equal(powershell(t, action, "$networkName='Different network'").status, 26);
  assert.equal(powershell(t, action.replace(guid, '00000000-0000-0000-0000-000000000001')).status, 20);
});

test('long quoted profile names fit the Windows command-line limit', async t => {
  const profileName = "Network'".repeat(32);
  windows(t, result(adapter, { profileName }), '', result({ ...adapter, profile: 'Private' }, { profileName }));
  assert.equal((await setNetworkProfile(host, 12, 'Private')).profile, 'Private');
});
