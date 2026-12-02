'use strict';
// Save PS5 SMSM — Arabic folder names.
// Older versions let Python read the download folder in the Windows Arabic code page, so a
// folder like "المستندات" became "ط§ظ„ظ…ط³طھظ†ط¯ط§طھ" and the console's files went there.
// 1) Make every Python process use UTF-8 so this cannot happen again.
// 2) Bring files from such a garbled folder back next to the real one (never overwriting real data).
const fs = require('node:fs');
const path = require('node:path');

function useUtf8Python(env = process.env) {
  env.PYTHONUTF8 = '1';
  env.PYTHONIOENCODING = 'utf-8';
}

// The name a UTF-8 path gets when it is read as Windows-1256 (Arabic).
function garbled(text) {
  try { return new TextDecoder('windows-1256').decode(Buffer.from(String(text), 'utf8')); } catch { return ''; }
}

// For each part of the path that has Arabic letters, the garbled twin of the whole path up to it.
function garbledTwins(folder) {
  const resolved = path.resolve(String(folder || ''));
  const parts = resolved.split(path.sep);
  const twins = [];
  for (let i = 1; i < parts.length; i++) {
    if (!/[^\x00-\x7f]/.test(parts[i])) continue;
    const twinPart = garbled(parts[i]);
    if (!twinPart || twinPart === parts[i]) continue;
    const real = parts.slice(0, i + 1).join(path.sep);
    const twin = [...parts.slice(0, i), twinPart].join(path.sep);
    twins.push({ real, twin });
  }
  return twins;
}

// Copy files that are missing (or empty) in the real folder; returns how many were copied.
function mergeInto(from, to, copied = { count: 0 }) {
  let entries = [];
  try { entries = fs.readdirSync(from, { withFileTypes: true }); } catch { return copied.count; }
  for (const entry of entries) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) { mergeInto(source, target, copied); continue; }
    if (!entry.isFile()) continue;
    try {
      const size = fs.statSync(source).size;
      let existing = -1;
      try { existing = fs.statSync(target).size; } catch {}
      if (size === 0 || existing > 0) continue;
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(source, target);
      copied.count++;
    } catch {}
  }
  return copied.count;
}

function repairGarbledFolders(folder, log = () => {}) {
  let total = 0;
  for (const { real, twin } of garbledTwins(folder)) {
    try { if (!fs.statSync(twin).isDirectory()) continue; } catch { continue; }
    const copied = mergeInto(twin, real);
    if (copied) log(`[smsm] recovered ${copied} file(s) from ${twin} into ${real}`);
    total += copied;
  }
  return total;
}

module.exports = { useUtf8Python, garbled, garbledTwins, mergeInto, repairGarbledFolders };
