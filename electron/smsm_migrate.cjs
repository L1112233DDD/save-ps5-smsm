// Save PS5 SMSM: on the first launch, carry settings over from an existing
// GarlicTransfer installation (authorization, pairing, saved accounts and
// local PC folders), then switch the interface to the SMSM skin and Arabic.
const fs = require('node:fs');
const path = require('node:path');

const SMSM_SKIN = 'smsm';
const SMSM_HOST_NAME = 'Save PS5 SMSM';
const COPIED = ['config.ini', 'local-pc.json', 'account-list.json', 'pairings'];

function rewriteConfig(text) {
  const lines = text.split(/\r?\n/).filter(line => !/^\s*(uiLayout|uiLanguage)\s*=/.test(line));
  const result = lines.map(line => (/^\s*uploadDisplayName\s*=\s*GarlicTransfer\s*$/.test(line)
    ? `uploadDisplayName=${SMSM_HOST_NAME}` : line));
  while (result.length && !result[result.length - 1].trim()) result.pop();
  result.push(`uiLayout=${SMSM_SKIN}`, 'uiLanguage=auto', '');
  return result.join('\n');
}

function migrateFromGarlicTransfer(app) {
  if (!app.isPackaged) return false;
  const target = app.getPath('userData');
  const source = path.join(app.getPath('appData'), 'garlic-transfer');
  if (path.resolve(source) === path.resolve(target)) return false;
  if (fs.existsSync(path.join(target, 'config.ini')) || !fs.existsSync(path.join(source, 'config.ini'))) return false;
  try {
    fs.mkdirSync(target, { recursive: true });
    for (const name of COPIED) {
      const from = path.join(source, name);
      if (!fs.existsSync(from)) continue;
      const to = path.join(target, name);
      if (name === 'config.ini') fs.writeFileSync(to, rewriteConfig(fs.readFileSync(from, 'utf8')));
      else fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: false });
    }
    return true;
  } catch (error) {
    console.error('Could not import GarlicTransfer settings:', error);
    return false;
  }
}

module.exports = { migrateFromGarlicTransfer, rewriteConfig, SMSM_SKIN, SMSM_HOST_NAME };
