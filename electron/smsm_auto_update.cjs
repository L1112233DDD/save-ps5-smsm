'use strict';
// Save PS5 SMSM — automatic update on Windows: download the installer from the
// official release, close the app, install silently and start the new version.
// Nothing shows on screen except the app's own progress bar.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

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

function installerName(url) {
  let name = '';
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch {}
  return /^[\w.\- ()]+\.(msi|exe)$/i.test(name) ? name : '';
}

// Function = Download, close, install and restart
async function installUpdate({ app, url, proxyUrl, fetchRemote, onProgress = () => {}, platform = process.platform }) {
  const name = installerName(url);
  if (platform !== 'win32' || !app.isPackaged || !name) return false;
  const folder = path.join(app.getPath('temp'), 'save-ps5-smsm-update');
  await fsp.mkdir(folder, { recursive: true });
  const file = path.join(folder, name);
  const partial = `${file}.part`;
  await fsp.rm(partial, { force: true });

  onProgress({ phase: 'download', percent: 0 });
  const response = await fetchRemote(url, { redirect: 'follow' }, proxyUrl);
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(partial, { flags: 'wx' });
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
    await fsp.rm(partial, { force: true });
    throw error;
  }
  if (total && received !== total) { await fsp.rm(partial, { force: true }); throw new Error('The update download was incomplete.'); }
  await fsp.rm(file, { force: true });
  await fsp.rename(partial, file);

  const script = path.join(folder, 'install-update.vbs');
  await fsp.writeFile(script, SCRIPT.split('\n').join('\r\n'), 'ascii');
  onProgress({ phase: 'install', percent: 100 });
  // Started through "cmd /c start" so it outlives the app. cmd runs without a console
  // (detached) and wscript has no window, so no black window appears.
  const child = spawn('cmd.exe', [
    '/d', '/s', '/c', 'start', '""', 'wscript.exe', '//B', '//Nologo', script,
    String(process.pid), file, process.execPath,
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  setTimeout(() => {
    app.quit();
    // If something keeps the window open, close anyway so the installer can replace the files.
    setTimeout(() => app.exit(0), 15000).unref?.();
  }, 1500);
  return true;
}

module.exports = { installUpdate, installerName, SCRIPT };
