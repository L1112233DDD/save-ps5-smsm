const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const pendingWrites = new Map();
const retryDelays = [50, 100, 200];

// Function = Names Path
function namesPath(root) {
  return path.join(root, 'console-names.json');
}

// Function = Read Names
function parseNames(data) {
  const names = JSON.parse(data);
  if (!names || typeof names !== 'object' || Array.isArray(names)) {
    throw new Error('The console-name cache is not a JSON object.');
  }
  return names;
}

// Function = Load Names
function loadConsoleNames(root) {
  try {
    return parseNames(fs.readFileSync(namesPath(root), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

// Function = Save Names
async function writeConsoleNames(filename, consoles, fileSystem) {
  const entries = new Map();
  for (const console of consoles) {
    const profile = typeof console?.profileId === 'string' ? console.profileId.trim()
      : typeof console?.hostId === 'string' ? console.hostId.trim() : '';
    const name = typeof console?.name === 'string' ? console.name : '';
    if (!profile || !name.trim()) continue;
    entries.set(profile, { name, firmware: typeof console?.firmware === 'string' ? console.firmware : '' });
  }
  if (!entries.size) return false;

  let saved;
  try { saved = parseNames(await fileSystem.readFile(filename, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    saved = {};
  }
  let names = saved;
  for (const [profile, entry] of entries) {
    const previous = Object.hasOwn(saved, profile) ? saved[profile] : null;
    if (previous && typeof previous === 'object' && !Array.isArray(previous)
      && Object.keys(previous).length === 2 && previous.name === entry.name && previous.firmware === entry.firmware) continue;
    if (names === saved) names = Object.assign(Object.create(null), saved);
    names[profile] = entry;
  }
  if (names === saved) return false;

  await fileSystem.mkdir(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  let owned = false;
  try {
    const handle = await fileSystem.open(temporary, 'wx', 0o600);
    owned = true;
    try { await handle.writeFile(`${JSON.stringify(names, null, 2)}\n`); }
    finally { await handle.close(); }
    for (let attempt = 0; ; attempt++) {
      try {
        await fileSystem.rename(temporary, filename);
        owned = false;
        return true;
      } catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= retryDelays.length) throw error;
        await delay(retryDelays[attempt]);
      }
    }
  } finally {
    if (owned) await fileSystem.unlink(temporary).catch(() => {});
  }
}

// Function = Queue Names
function recordConsoleNames(root, consoles, { fileSystem = fs.promises } = {}) {
  const filename = path.resolve(namesPath(root));
  const previous = pendingWrites.get(filename) || Promise.resolve();
  const task = previous.catch(() => {}).then(() => writeConsoleNames(filename, consoles, fileSystem));
  pendingWrites.set(filename, task);
  const finish = () => { if (pendingWrites.get(filename) === task) pendingWrites.delete(filename); };
  task.then(finish, finish);
  return task;
}

module.exports = { loadConsoleNames, recordConsoleNames };
