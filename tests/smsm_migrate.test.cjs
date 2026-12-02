const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { migrateFromGarlicTransfer, rewriteConfig } = require('../electron/smsm_migrate.cjs');

function fakeApp(root, packaged = true) {
  return { isPackaged: packaged, getPath: name => (name === 'appData' ? root : path.join(root, 'Save PS5 SMSM')) };
}

test('config import switches to the SMSM skin and Arabic and renames the PS5 host', () => {
  const text = rewriteConfig('; GarlicTransfer settings\nworkerKey=K\nuiLayout=halo\nuiLanguage=en\nuploadDisplayName=GarlicTransfer\n');
  assert.match(text, /^workerKey=K$/m);
  assert.match(text, /^uiLayout=smsm$/m);
  assert.match(text, /^uiLanguage=auto$/m);
  assert.match(text, /^uploadDisplayName=Save PS5 SMSM$/m);
  assert.doesNotMatch(text, /halo|uiLanguage=en/);
  assert.match(rewriteConfig('uploadDisplayName=My PC\n'), /^uploadDisplayName=My PC$/m);
});

test('first launch copies GarlicTransfer settings once and never overwrites', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smsm-migrate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'garlic-transfer');
  fs.mkdirSync(path.join(source, 'pairings'), { recursive: true });
  fs.writeFileSync(path.join(source, 'config.ini'), 'authorizedUser=ME\n');
  fs.writeFileSync(path.join(source, 'pairings', 'p.bin'), 'x');
  const app = fakeApp(root);
  assert.equal(migrateFromGarlicTransfer(app), true);
  const target = path.join(root, 'Save PS5 SMSM');
  assert.equal(fs.readFileSync(path.join(target, 'pairings', 'p.bin'), 'utf8'), 'x');
  fs.writeFileSync(path.join(target, 'config.ini'), 'mine\n');
  assert.equal(migrateFromGarlicTransfer(app), false);
  assert.equal(fs.readFileSync(path.join(target, 'config.ini'), 'utf8'), 'mine\n');
  assert.equal(migrateFromGarlicTransfer(fakeApp(path.join(root, 'empty'))), false);
  assert.equal(migrateFromGarlicTransfer(fakeApp(root, false)), false);
});
