'use strict';
// Save PS5 SMSM — main-process helpers for the easy mode (smsm_easy.js).
const fs = require('node:fs/promises');
const path = require('node:path');

// fs.mkdir({ recursive }) spins forever on Windows when Defender's "Controlled folder access"
// blocks the folder (it answers ENOENT); make each level by hand and say what is wrong.
async function makeFolder(dir) {
  const missing = [];
  let at = path.resolve(dir);
  for (;;) {
    try { if ((await fs.stat(at)).isDirectory()) break; } catch {}
    missing.unshift(at);
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  for (const folder of missing) {
    try { await fs.mkdir(folder); } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw new Error('ويندوز منع البرنامج يكتب في مجلد المستندات (حماية المجلدات في Windows Security). '
        + 'افتح Windows Security ← الحماية من الفيروسات ← الحماية من برامج الفدية ← السماح لتطبيق، وأضف GarlicTransfer.exe.');
    }
  }
}


const USER = /^[0-9a-f]{8}$/i;
const TITLE = /^(PPSA|CUSA)[0-9]{5}$/i;
const PS5_TITLE = /^PPSA[0-9]{5}$/i;

// Function = Is child inside parent
function inside(parent, child) {
  const relative = path.relative(parent, child);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// Function = PS5 game folders inside a folder the user picked
// The folder itself can be one game (PPSA12345), or hold several game folders,
// or hold user folders (8 hex digits) that hold game folders.
async function findGameFolders(folder, depth = 0) {
  const stat = await fs.stat(folder);
  if (!stat.isDirectory()) return { games: [], skipped: [] };
  const name = path.basename(folder);
  if (PS5_TITLE.test(name)) return { games: [folder], skipped: [] };
  if (TITLE.test(name)) return { games: [], skipped: [name.toUpperCase()] };
  const result = { games: [], skipped: [] };
  if (depth >= 2) return result;
  for (const child of await fs.readdir(folder, { withFileTypes: true })) {
    if (!child.isDirectory()) continue;
    if (TITLE.test(child.name) || (depth === 0 && USER.test(child.name))) {
      const found = await findGameFolders(path.join(folder, child.name), depth + 1);
      result.games.push(...found.games);
      result.skipped.push(...found.skipped);
    }
  }
  return result;
}

// Function = Check a game folder holds only encrypted save files
async function checkGameFolder(folder) {
  const children = await fs.readdir(folder, { withFileTypes: true });
  const files = children.filter(child => child.isFile());
  if (!files.length || children.length !== files.length) return false;
  return true;
}

function registerEasyMode({ ipcMain, dialog, pcStore, windowFor, isBusy, getUsers }) {
  // Users (PS5 accounts) of every PlayStation the app has read before.
  ipcMain.handle('smsm:easy-console-users', async (_event, root) => {
    if (typeof root !== 'string' || !path.isAbsolute(root)) return [];
    let children = [];
    try { children = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
    const users = [];
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const metadata = path.join(root, child.name, 'Transfer-Metadata', 'metadata.db');
      try { await fs.access(metadata); } catch { continue; }
      try { users.push(...(await getUsers(metadata)).map(user => ({ ...user, console: child.name }))); } catch {}
    }
    return users;
  });

  // Pick a folder of saves on the PC and list the PS5 games in it.
  const nameOf = id => { const name = require('./titles.cjs').titleName(id); /* loaded on use: titles.cjs needs electron */ return name && name !== 'Unknown title' ? name : ''; };
  ipcMain.handle('smsm:easy-pick-games', async event => {
    const result = await dialog.showOpenDialog(windowFor(event), {
      title: 'اختر مجلد التخزينة (أو مجلد فيه أكثر من لعبة)', properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const found = await findGameFolders(result.filePaths[0]);
    const games = [];
    const unreadable = [];
    for (const folder of found.games) {
      if (await checkGameFolder(folder)) games.push({ folder, titleId: path.basename(folder).toUpperCase(), name: nameOf(path.basename(folder)) });
      else unreadable.push(path.basename(folder).toUpperCase());
    }
    const seen = new Set();
    return {
      folder: result.filePaths[0],
      games: games.filter(game => !seen.has(game.titleId) && seen.add(game.titleId)),
      skipped: found.skipped, unreadable,
    };
  });

  // Copy the user's original save of a game to a work folder, and point the
  // PC saves folder at it, so a ready-made save never touches the original.
  ipcMain.handle('smsm:easy-stage-original', async (_event, { profile, userId, titleId } = {}) => {
    if (isBusy()) throw new Error('stop the active transfer first');
    if (typeof profile !== 'string' || !path.isAbsolute(profile)) throw new Error('invalid console folder');
    if (!USER.test(String(userId)) || !PS5_TITLE.test(String(titleId))) throw new Error('invalid user or game');
    const user = String(userId).toLowerCase();
    const title = String(titleId).toUpperCase();
    const source = path.join(profile, 'Saves', user, title);
    const stageRoot = path.join(profile, 'Other Needed Data', 'SMSM-ready', user);
    const destination = path.join(stageRoot, title);
    if (!inside(profile, destination)) throw new Error('invalid console folder');
    if (!(await checkGameFolder(source).catch(() => false))) throw new Error('original save not downloaded');
    await fs.rm(stageRoot, { recursive: true, force: true });
    await makeFolder(stageRoot);
    await fs.cp(source, destination, { recursive: true, errorOnExist: true, force: false });
    const previous = (await pcStore.status()).root || '';
    await pcStore.setRoot(stageRoot);
    return { folder: destination, previousRoot: previous };
  });

  // Keep only the ready save's own files in the work folder (e.g. a money save that is
  // just sce_sdmemory: the user's other slots would make the game load the old progress).
  ipcMain.handle('smsm:easy-keep-only', async (_event, { folder, names } = {}) => {
    if (typeof folder !== 'string' || !path.isAbsolute(folder) || !Array.isArray(names) || !names.length) throw new Error('invalid folder');
    const marker = `${path.sep}Other Needed Data${path.sep}SMSM-ready${path.sep}`;
    if (!path.resolve(folder).includes(marker) || !PS5_TITLE.test(path.basename(folder))) throw new Error('invalid folder');
    const keep = new Set(names.map(name => String(name).toLowerCase()));
    const files = await fs.readdir(folder, { withFileTypes: true });
    if (!files.some(file => keep.has(file.name.toLowerCase()))) throw new Error('ready save files are missing');
    let removed = 0;
    for (const file of files) {
      if (keep.has(file.name.toLowerCase())) continue;
      await fs.rm(path.join(folder, file.name), { recursive: true, force: true });
      removed++;
    }
    return removed;
  });

  // Open a save guide's video or page in the browser (known guide sites only).
  ipcMain.handle('smsm:easy-open-link', async (_event, url) => {
    let link;
    try { link = new URL(String(url)); } catch { return false; }
    const hosts = /^(?:www\.)?(?:youtube\.com|youtu\.be|powerpyx\.com|gameranx\.com)$/i;
    if (link.protocol !== 'https:' || !hosts.test(link.hostname)) return false;
    await require('electron').shell.openExternal(link.href);
    return true;
  });

  // Put the PC saves folder back to what the user had before.
  ipcMain.handle('smsm:easy-restore-pc-root', async (_event, root) => {
    if (typeof root !== 'string' || !root) return false;
    try { await pcStore.setRoot(root); return true; } catch { return false; }
  });
}

module.exports = { registerEasyMode, findGameFolders, checkGameFolder };
