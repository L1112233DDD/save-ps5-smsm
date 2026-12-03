'use strict';
// Save PS5 SMSM — automatic update on Windows: download the installer from the
// official release, close the app, install silently and start the new version.
// Nothing shows on screen except the app's own progress bar.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
// Electron opens ".asar" files as folders; the real file functions see them as plain files.
let rawFs = fs;
try { rawFs = require('original-fs'); } catch {}
const rawFsp = rawFs.promises;

// Runs under wscript.exe, a program with no window: waits for the app to close,
// installs with no installer window, then starts the new version.
const SCRIPT = String.raw`Option Explicit
Dim shell, fso, wmi, args, pid, installer, app, folder, logFile, i, query
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
Set wmi = GetObject("winmgmts:{impersonationLevel=impersonate}!\\.\root\cimv2")
Set args = WScript.Arguments
pid = args(0)
installer = args(1)
app = args(2)
folder = fso.GetParentFolderName(installer)
logFile = folder & "\install-update.log"
For i = 1 To 240
  If wmi.ExecQuery("SELECT ProcessId FROM Win32_Process WHERE ProcessId=" & CLng(pid)).Count = 0 Then Exit For
  WScript.Sleep 500
Next
WScript.Sleep 1000
If LCase(fso.GetExtensionName(installer)) = "msi" Then
  shell.Run "msiexec.exe /i """ & installer & """ /qn /norestart /l*v """ & logFile & """", 0, True
Else
  shell.Run """" & installer & """ /S", 0, True
End If
WScript.Sleep 2000
query = "SELECT ProcessId FROM Win32_Process WHERE ExecutablePath='" & Replace(Replace(app, "\", "\\"), "'", "\'") & "'"
If wmi.ExecQuery(query).Count = 0 And fso.FileExists(app) Then shell.Run """" & app & """", 1, False
On Error Resume Next
fso.DeleteFile installer, True
`;

// Swaps the app's own files (app.asar, poc, data) in place after the app closes,
// keeping the old ones until the new ones are in, then starts the app again.
const PATCH_SCRIPT = String.raw`Option Explicit
Dim shell, fso, wmi, args, pid, stage, res, app, items, item, src, dst, old, ok, i, query, done, relaunch
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
Set wmi = GetObject("winmgmts:{impersonationLevel=impersonate}!\\.\root\cimv2")
Set args = WScript.Arguments
pid = args(0)
stage = args(1)
res = args(2)
app = args(3)
relaunch = True
If args.Count > 4 Then relaunch = (args(4) <> "0")
For i = 1 To 240
  If wmi.ExecQuery("SELECT ProcessId FROM Win32_Process WHERE ProcessId=" & CLng(pid)).Count = 0 Then Exit For
  WScript.Sleep 500
Next
WScript.Sleep 1500
items = Array("app.asar", "poc", "data", "requirements.txt")
ok = True
On Error Resume Next
For Each item In items
  src = stage & "\" & item
  dst = res & "\" & item
  old = dst & ".old"
  If fso.FileExists(src) Or fso.FolderExists(src) Then
    If fso.FileExists(old) Then fso.DeleteFile old, True
    If fso.FolderExists(old) Then fso.DeleteFolder old, True
    Err.Clear
    done = False
    For i = 1 To 20
      If fso.FileExists(dst) Then
        fso.MoveFile dst, old
      ElseIf fso.FolderExists(dst) Then
        fso.MoveFolder dst, old
      End If
      If Err.Number = 0 Then
        done = True
        Exit For
      End If
      Err.Clear
      WScript.Sleep 500
    Next
    If Not done Then ok = False
    If ok Then
      If fso.FileExists(src) Then fso.CopyFile src, dst, True Else fso.CopyFolder src, dst, True
      If Err.Number <> 0 Then ok = False
      Err.Clear
    End If
  End If
  If Not ok Then Exit For
Next
For Each item In items
  dst = res & "\" & item
  old = dst & ".old"
  If fso.FileExists(old) Or fso.FolderExists(old) Then
    If ok Then
      If fso.FileExists(old) Then fso.DeleteFile old, True Else fso.DeleteFolder old, True
    Else
      If fso.FileExists(dst) Then fso.DeleteFile dst, True
      If fso.FolderExists(dst) Then fso.DeleteFolder dst, True
      If fso.FileExists(old) Then fso.MoveFile old, dst Else fso.MoveFolder old, dst
    End If
  End If
  Err.Clear
Next
fso.DeleteFolder stage, True
If Not relaunch Then WScript.Quit
query = "SELECT ProcessId FROM Win32_Process WHERE ExecutablePath='" & Replace(Replace(app, "\", "\\"), "'", "\'") & "'"
If wmi.ExecQuery(query).Count = 0 And fso.FileExists(app) Then shell.Run """" & app & """", 1, False
`;

// Where the small "app files" package of a release lives, next to its installer.
function patchUrls(url) {
  const match = /^(https:\/\/github\.com\/[^?#]+\/releases\/download\/[^/?#]+)\/[^/?#]*?(\d+\.\d+\.\d+)[^/?#]*$/i.exec(String(url || ''));
  if (!match) return null;
  return { manifest: `${match[1]}/Save-PS5-SMSM-${match[2]}-app.json`, zip: `${match[1]}/Save-PS5-SMSM-${match[2]}-app.zip`, version: match[2] };
}

async function sha256File(file) {
  const hash = require('node:crypto').createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function download(url, target, { fetchRemote, proxyUrl, onProgress }) {
  const response = await fetchRemote(url, { redirect: 'follow' }, proxyUrl);
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  await fsp.rm(target, { force: true });
  const out = fs.createWriteStream(target, { flags: 'wx' });
  let received = 0, last = -1;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (!out.write(value)) await new Promise(resolve => out.once('drain', resolve));
      const percent = total ? Math.floor((received / total) * 100) : 0;
      if (percent !== last) { last = percent; onProgress({ phase: 'download', percent, received, total }); }
    }
    await new Promise((resolve, reject) => out.end(error => (error ? reject(error) : resolve())));
  } catch (error) {
    out.destroy();
    await fsp.rm(target, { force: true });
    throw error;
  }
  if (total && received !== total) { await fsp.rm(target, { force: true }); throw new Error('The update download was incomplete.'); }
}

function launchHidden(script, args) {
  // "cmd /c start" lets the script outlive the app; cmd has no console (detached)
  // and wscript has no window, so nothing appears on screen.
  const child = spawn('cmd.exe', ['/d', '/s', '/c', 'start', '""', 'wscript.exe', '//B', '//Nologo', script, ...args],
    { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}

function closeApp(app) {
  setTimeout(() => {
    app.quit();
    // If something keeps the window open, close anyway so the files can be replaced.
    setTimeout(() => app.exit(0), 15000).unref?.();
  }, 1500);
}

// Function = Small in-place update (only the app's own files), when this install can take it.
// Downloads and unpacks it next to the app; returns what applyPatch needs, or null.
async function preparePatch({ url, proxyUrl, fetchRemote, onProgress = () => {}, folder, resources = process.resourcesPath }) {
  const urls = patchUrls(url);
  if (!urls || !resources) return null;
  let manifest;
  try {
    const response = await fetchRemote(urls.manifest, { redirect: 'follow' }, proxyUrl);
    if (!response.ok) return null;
    manifest = JSON.parse((await response.text()).replace(/^\uFEFF/, ''));
  } catch { return null; }
  if (!manifest || manifest.version !== urls.version || !/^[0-9a-f]{64}$/i.test(String(manifest.sha256 || ''))) return null;
  // Python and Electron are not in the small package: if they changed, use the full installer.
  if (manifest.electron !== process.versions.electron) return null;
  try {
    if (manifest.requirements !== await sha256File(path.join(resources, 'requirements.txt'))) return null;
    const probe = path.join(resources, `.smsm-write-test-${process.pid}`);
    await fsp.writeFile(probe, '');
    await fsp.rm(probe, { force: true });
  } catch { return null; }

  const zip = path.join(folder, `Save-PS5-SMSM-${urls.version}-app.zip`);
  await download(urls.zip, zip, { fetchRemote, proxyUrl, onProgress });
  if ((await sha256File(zip)) !== String(manifest.sha256).toLowerCase()) { await fsp.rm(zip, { force: true }); throw new Error('The update file is damaged. Try again.'); }
  const stage = path.join(folder, `app-${urls.version}`);
  await rawFsp.rm(stage, { recursive: true, force: true });
  await rawFsp.mkdir(stage, { recursive: true });
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const result = require('node:child_process').spawnSync(tar, ['-x', '-f', zip, '-C', stage], { windowsHide: true, stdio: 'ignore' });
  await fsp.rm(zip, { force: true });
  if (result.status !== 0 || !rawFs.existsSync(path.join(stage, 'app.asar'))) {
    await rawFsp.rm(stage, { recursive: true, force: true });
    return null;
  }
  const script = path.join(folder, 'apply-update.vbs');
  await fsp.writeFile(script, PATCH_SCRIPT.split('\n').join('\r\n'), 'ascii');
  return { script, stage, resources, version: urls.version };
}

// Swap the files once this app has closed. relaunch=false: just update, the user closed the app.
function applyPatch(prepared, { relaunch = true } = {}) {
  launchHidden(prepared.script, [String(process.pid), prepared.stage, prepared.resources, process.execPath, relaunch ? '1' : '0']);
}

async function tryPatch({ app, url, proxyUrl, fetchRemote, onProgress = () => {}, folder, resources = process.resourcesPath }) {
  const prepared = await preparePatch({ url, proxyUrl, fetchRemote, onProgress, folder, resources });
  if (!prepared) return false;
  onProgress({ phase: 'install', percent: 100 });
  applyPatch(prepared, { relaunch: true });
  closeApp(app);
  return true;
}

// Function = Quiet update: fetch the small update in the background; it goes in when the app closes.
let pending = null;
async function prepareQuietUpdate({ app, url, proxyUrl, fetchRemote, resources }) {
  if (process.platform !== 'win32' || !app.isPackaged) return null;
  if (pending) return { version: pending.version };
  const folder = path.join(app.getPath('temp'), 'save-ps5-smsm-update');
  await fsp.mkdir(folder, { recursive: true });
  pending = await preparePatch({ url, proxyUrl, fetchRemote, folder, resources });
  return pending ? { version: pending.version } : null;
}
function applyQuietUpdateOnQuit() {
  if (!pending) return false;
  const prepared = pending;
  pending = null;
  applyPatch(prepared, { relaunch: false });
  return true;
}
function applyQuietUpdateNow(app) {
  if (!pending) return false;
  const prepared = pending;
  pending = null;
  applyPatch(prepared, { relaunch: true });
  closeApp(app);
  return true;
}

function installerName(url) {
  let name = '';
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch {}
  return /^[\w.\- ()]+\.(msi|exe)$/i.test(name) ? name : '';
}

// Function = Download, close, install and restart
async function installUpdate({ app, url, proxyUrl, fetchRemote, onProgress = () => {}, platform = process.platform, resources }) {
  const name = installerName(url);
  if (platform !== 'win32' || !app.isPackaged || !name) return false;
  const folder = path.join(app.getPath('temp'), 'save-ps5-smsm-update');
  await fsp.mkdir(folder, { recursive: true });
  onProgress({ phase: 'download', percent: 0 });

  // First choice: swap only the app's files (a few MB, no installer at all).
  if (await tryPatch({ app, url, proxyUrl, fetchRemote, onProgress, folder, resources })) return true;

  // Otherwise the full installer, run silently.
  const file = path.join(folder, name);
  const partial = `${file}.part`;
  await download(url, partial, { fetchRemote, proxyUrl, onProgress });
  await fsp.rm(file, { force: true });
  await fsp.rename(partial, file);
  const script = path.join(folder, 'install-update.vbs');
  await fsp.writeFile(script, SCRIPT.split('\n').join('\r\n'), 'ascii');
  onProgress({ phase: 'install', percent: 100 });
  launchHidden(script, [String(process.pid), file, process.execPath]);
  closeApp(app);
  return true;
}

module.exports = { download, sha256File, installUpdate, installerName, patchUrls, tryPatch, preparePatch, applyPatch, prepareQuietUpdate, applyQuietUpdateOnQuit, applyQuietUpdateNow, SCRIPT, PATCH_SCRIPT };
