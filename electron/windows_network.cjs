const childProcess = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const routeChanged = 'The adapter for this PS5 changed. Refresh the network status and try again.';
const profileChanged = 'The network profile changed. Refresh the network status and try again.';
const managedProfile = 'Windows manages this network profile. Only Public or Private networks can be changed here.';
const guidFormat = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
let networkScript;

// Function = Encode Command
function encoded(command) {
  return Buffer.from(command, 'utf16le').toString('base64');
}

// Function = Windows Command
function runPowerShell(command, timeout) {
  const executable = path.win32.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command];
  return new Promise((resolve, reject) => {
    if (executable.length + args.join(' ').length + 32 >= 32767) {
      reject(new Error('The Windows network command is too long. Open Windows network settings to make this change.'));
      return;
    }
    childProcess.execFile(executable, args,
      { windowsHide: true, timeout, encoding: 'utf8' }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout.trim());
        let message = (stderr || '').trim();
        if (error.code === 20) message = routeChanged;
        if (error.code === 21) message = 'Administrator approval was cancelled. Network settings were not changed.';
        if (error.code === 22) message = 'Windows could not change these network settings. Check administrator access and Windows networking policy.';
        if (error.code === 24) message = managedProfile;
        if (error.code === 26) message = profileChanged;
        if (error.killed) message = 'Windows timed out checking the network adapter.';
        reject(new Error(message || 'Windows PowerShell could not complete the network check.'));
      });
  });
}

// Function = Console Address
function checkHost(host) {
  if (process.platform !== 'win32') throw new Error('Adapter settings are available on Windows.');
  if (typeof host !== 'string' || !net.isIPv4(host)) throw new Error('Select a PS5 with a valid IPv4 address.');
}

// Function = Adapter Command
function adapterCommand(host) {
  checkHost(host);
  networkScript ??= fs.readFileSync(path.join(__dirname, 'windows_network.ps1'), 'utf8')
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n');
  return `& {\n${networkScript}\n} -ConsoleAddress '${host}'`;
}

// Function = Adapter Details
async function readAdapter(command) {
  const result = JSON.parse(await runPowerShell(command, 15000));
  if (!guidFormat.test(result.interfaceGuid) || !Number.isInteger(result.interfaceIndex) ||
      result.interfaceIndex <= 0 || result.interfaceIndex > 0xffffffff || typeof result.ipv6Enabled !== 'boolean' ||
      ['ipv6BindingAvailable', 'ipv6SystemDisabled'].some(key => result[key] !== undefined && typeof result[key] !== 'boolean')) {
    throw new Error('Windows returned incomplete network adapter information.');
  }
  result.ipv6BindingAvailable ??= true;
  result.ipv6SystemDisabled ??= false;
  return result;
}

// Function = Public Status
function publicStatus({ interfaceGuid, profileName, ...status }) {
  return status;
}

// Function = Adapter Guard
function checkIndex(index) {
  if (!Number.isInteger(index) || index <= 0 || index > 0xffffffff) {
    throw new Error('Refresh the network status before changing adapter settings.');
  }
}

// Function = Administrator Action
async function elevate(command) {
  const action = encoded(command);
  return runPowerShell(`
    try {
      $process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop -ArgumentList '-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand','${action}'
      if ($process.ExitCode -in @(20,24,26)) { exit $process.ExitCode }
      if ($process.ExitCode -ne 0) { exit 22 }
    } catch {
      $cause = $_.Exception
      while ($cause) {
        if ($cause.NativeErrorCode -eq 1223 -or ($cause.HResult -band 0xffff) -eq 1223) { exit 21 }
        $cause = $cause.InnerException
      }
      exit 22
    }`, 0);
}

// Function = Check PS5 Adapter
async function getNetworkStatus(host) {
  return publicStatus(await readAdapter(adapterCommand(host)));
}

// Function = Adapter Properties
async function openAdapterProperties(host, expectedInterfaceIndex) {
  checkHost(host);
  let adapter;
  if (expectedInterfaceIndex !== undefined) {
    checkIndex(expectedInterfaceIndex);
    try { adapter = await readAdapter(adapterCommand(host)); }
    catch { /* Open the general Windows panel if a read-only check is blocked. */ }
    if (adapter && adapter.interfaceIndex !== expectedInterfaceIndex) throw new Error(routeChanged);
  }
  const executable = path.win32.join(process.env.SystemRoot, 'System32', 'control.exe');
  const panel = path.win32.join(process.env.SystemRoot, 'System32', 'ncpa.cpl');
  await new Promise((resolve, reject) => {
    const child = childProcess.spawn(executable, [panel],
      { windowsHide: false, detached: true, stdio: 'ignore' });
    child.once('error', () => reject(new Error('Windows could not start Network Connections. Open Windows network settings manually.')));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  return { opened: 'connections', interfaceAlias: adapter?.interfaceAlias || '' };
}

// Function = Set Network Profile
async function setNetworkProfile(host, expectedInterfaceIndex, profile) {
  checkIndex(expectedInterfaceIndex);
  if (!['Public', 'Private'].includes(profile)) throw new Error('Choose Public or Private for the network profile.');
  const command = adapterCommand(host);
  const before = await readAdapter(command);
  if (before.interfaceIndex !== expectedInterfaceIndex) throw new Error(routeChanged);
  if (!['Public', 'Private'].includes(before.profile)) throw new Error(managedProfile);
  if (before.profile === profile) return publicStatus(before);
  const name = String(before.profileName || '').replace(/'/g, "''");
  await elevate(`${command} -NetworkCategory '${profile}' -ExpectedIndex ${expectedInterfaceIndex} -ExpectedGuid '${before.interfaceGuid}' -ExpectedProfileName '${name}'`);
  const after = await readAdapter(command);
  if (after.interfaceGuid !== before.interfaceGuid || after.interfaceIndex !== expectedInterfaceIndex) throw new Error(routeChanged);
  if (String(after.profileName || '') !== String(before.profileName || '')) throw new Error(profileChanged);
  if (after.profile !== profile) throw new Error('Windows did not change the network profile. Check Windows networking policy.');
  return publicStatus(after);
}

module.exports = { getNetworkStatus, openAdapterProperties, setNetworkProfile };
