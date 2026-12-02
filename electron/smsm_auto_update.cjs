'use strict';
// Save PS5 SMSM — automatic update on Windows: download the installer from the
// official release, close the app, install quietly and start the new version.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SCRIPT = `param([int]$AppPid, [string]$Installer, [string]$App)
$ErrorActionPreference = 'Continue'
try { Wait-Process -Id $AppPid -Timeout 120 -ErrorAction SilentlyContinue } catch {}
Start-Sleep -Seconds 1
if ($Installer -like '*.msi') {
  Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('"' + $Installer + '"'), '/passive', '/norestart') -Wait
} else {
  Start-Process -FilePath $Installer -ArgumentList @('/S') -Wait
}
Start-Sleep -Seconds 1
Start-Sleep -Seconds 2
$running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $App }
if (-not $running -and (Test-Path -LiteralPath $App)) { Start-Process -FilePath $App }
Remove-Item -LiteralPath $Installer -Force -ErrorAction SilentlyContinue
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

  const script = path.join(folder, 'install-update.ps1');
  await fsp.writeFile(script, '﻿' + SCRIPT, 'utf8');
  onProgress({ phase: 'install', percent: 100 });
  // A detached PowerShell started straight from Electron never runs its script,
  // so start it through "cmd /c start", which outlives the app.
  const child = spawn('cmd.exe', [
    '/d', '/s', '/c', 'start', '""', '/b', 'powershell.exe',
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script,
    '-AppPid', String(process.pid), '-Installer', file, '-App', process.execPath,
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  setTimeout(() => {
    app.quit();
    // If something keeps the window open, close anyway so the installer can replace the files.
    setTimeout(() => app.exit(0), 15000).unref?.();
  }, 1500);
  return true;
}

module.exports = { installUpdate, installerName };
