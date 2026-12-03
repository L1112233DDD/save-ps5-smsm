const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPlan, serverStatus, slotParts, extraSlots, progressFile, readCatalog } = require('../electron/smsm_ready_save.cjs');

function tree(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smsm-ready-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (relative, data = 'x') => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  };
  return { root, write };
}
const inventory = files => ({ entries: [{ id: 'me/PPSA01547', title: 'PPSA01547', owner: 'me', files: files.map(file => ({ file, size: 1 })) }] });
const noZip = async () => { throw new Error('no zip expected'); };

test('encrypted pieces are found, the game comes from the folder name, the current-save file goes last', async t => {
  const { root, write } = tree(t);
  write('Grand Theft Auto VI -PPSA01547/sdimg_sce_sdmemory');
  write('Grand Theft Auto VI -PPSA01547/sdimg_SAVEDATASARC0000');
  write('Grand Theft Auto VI -PPSA01547/readme.txt');
  write('Grand Theft Auto VI -PPSA01547/sdimg_empty', '');
  const plan = await buildPlan(root, inventory(['sdimg_SAVEDATASARC0000']), { extractZip: noZip });
  assert.equal(plan.titleId, 'PPSA01547');
  assert.deepEqual(plan.items.map(item => item.name), ['sdimg_SAVEDATASARC0000', 'sdimg_sce_sdmemory']);
  assert.equal(plan.hasMemory, true);
  assert.deepEqual(plan.warnings, []);
});

test('the game is guessed from the user\'s own save names and a missing current-save file warns', async t => {
  const { root, write } = tree(t);
  write('pack/sdimg_SAVEDATASARC0001');
  const plan = await buildPlan(root, inventory(['sdimg_SAVEDATASARC0001']), { extractZip: noZip });
  assert.equal(plan.titleId, 'PPSA01547');
  assert.equal(plan.hasMemory, false);
  assert.equal(plan.warnings.length, 1);
});

test('without the user\'s original save for that game, the plan explains what to do', async t => {
  const { root, write } = tree(t);
  write('PPSA99999/sdimg_SAVEDATA0');
  await assert.rejects(buildPlan(root, inventory(['x']), { extractZip: noZip }), /PPSA99999/);
  const empty = tree(t);
  await assert.rejects(buildPlan(empty.root, inventory(['x']), { extractZip: noZip }), /ما لقيت/);
});

test('server queue and job states show in Arabic under the current step', () => {
  assert.equal(serverStatus('decrypt: queued at position 3 of 5'), 'تنتظر دورها في سيرفر garlicsaves (3 من 5)');
  assert.equal(serverStatus('encrypt: running'), 'السيرفر يشتغل عليها');
  assert.equal(serverStatus('Downloading the result…'), 'أنزّل النتيجة');
  assert.equal(serverStatus('Preparing decrypt…'), '');
});

test('platinum mode finds the user\'s other slots of the same kind', () => {
  assert.deepEqual(slotParts('sdimg_SAVEDATASARC0003'), { prefix: 'sdimg_savedatasarc', inner: 'SARC0003' });
  assert.equal(slotParts('sdimg_sce_sdmemory'), null);
  assert.equal(slotParts('sdimg_SAVEDATAPlayer'), null);
  const items = [{ name: 'sdimg_SAVEDATASARC0000' }, { name: 'sdimg_sce_sdmemory' }];
  const files = ['sdimg_SAVEDATAPlayer', 'sdimg_SAVEDATASARC0000', 'sdimg_SAVEDATASARC0002', 'sdimg_SAVEDATASARC0001',
    'sdimg_SAVEDATASettingsProfileSettings', 'sdimg_sce_sdmemory'].map(file => ({ file }));
  assert.deepEqual(extraSlots(items, files).map(file => file.file), ['sdimg_SAVEDATASARC0001', 'sdimg_SAVEDATASARC0002']);
  assert.deepEqual(extraSlots([{ name: 'sdimg_sce_sdmemory' }], files), []);
});

test('the progress file of an opened slot is found by name, or as the only data file', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smsm-slot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'sce_sys'));
  for (const name of ['SARC0003', 'chives.json', 'chives.dat']) fs.writeFileSync(path.join(root, name), 'x');
  assert.equal(await progressFile(root, 'sdimg_SAVEDATASARC0003'), path.join(root, 'SARC0003'));
  assert.equal(await progressFile(root, 'sdimg_SAVEDATASLOT07'), path.join(root, 'SARC0003'));
  fs.writeFileSync(path.join(root, 'other.bin'), 'y');
  assert.equal(await progressFile(root, 'sdimg_SAVEDATASLOT07'), null);
});

test('SMSM\'s saves list only allows downloads from this repository', () => {
  const list = readCatalog();
  assert.ok(list.length >= 1);
  for (const entry of list) {
    assert.match(entry.url, /^https:\/\/raw\.githubusercontent\.com\/L1112233DDD\/save-ps5-smsm\//);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  }
});
