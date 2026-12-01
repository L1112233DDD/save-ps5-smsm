const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadConsoleNames, recordConsoleNames } = require('../electron/console_names.cjs');

test('console names persist by host ID', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'garlic-console-names-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await recordConsoleNames(root, [{ hostId: 'aaa', name: 'fert', firmware: '13.60' }]);
  await recordConsoleNames(root, [{ hostId: 'bbb', name: '1360', firmware: '13.60' }]);
  assert.deepEqual(loadConsoleNames(root), {
    aaa: { name: 'fert', firmware: '13.60' },
    bbb: { name: '1360', firmware: '13.60' },
  });
});

// Function = Profile Name Cache
test('normalized console identities keep names attached to the original profile folder', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'garlic-console-profile-names-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { normalizeConsole } = require('../electron/console_info.js');
  const raw = { host: '192.0.2.42', hostId: ' aabbccddeeff ', name: 'My PS5', type: 'PS5', firmware: '13600000' };
  await recordConsoleNames(root, [raw]);
  assert.deepEqual(loadConsoleNames(root), { aabbccddeeff: { name: 'My PS5', firmware: '13600000' } });
  await recordConsoleNames(root, [normalizeConsole({ ...raw, name: 'Renamed PS5' })]);
  assert.deepEqual(loadConsoleNames(root), { aabbccddeeff: { name: 'Renamed PS5', firmware: '13600000' } });
});

// Function = Cache Fixture
async function cacheFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'garlic-console-cache-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'console-names.json');
  const original = JSON.stringify({ aaa: { name: 'Original PS5', firmware: '13.60' } }) + '\n';
  await fs.writeFile(file, original);
  return { root, file, original };
}

test('a temporary Windows cache lock is retried without losing saved console names', async t => {
  const f = await cacheFixture(t);
  let renames = 0;
  const temporary = [];
  const fileSystem = { ...fs, async rename(from, to) {
    renames++; temporary.push(from);
    if (renames < 3) throw Object.assign(new Error('temporarily locked'), { code: renames === 1 ? 'EPERM' : 'EBUSY' });
    return fs.rename(from, to);
  } };
  assert.equal(await recordConsoleNames(f.root, [{ hostId: 'bbb', name: 'New PS5', firmware: '14.23' }], { fileSystem }), true);
  assert.equal(renames, 3);
  assert.deepEqual(loadConsoleNames(f.root), {
    aaa: { name: 'Original PS5', firmware: '13.60' },
    bbb: { name: 'New PS5', firmware: '14.23' },
  });
  assert.ok(temporary.every(file => file !== f.file && file !== f.file + '.tmp'));
  assert.deepEqual(await fs.readdir(f.root), ['console-names.json']);
});

test('a permanently blocked cache keeps the old file and cleans only its own temporary file', async t => {
  const f = await cacheFixture(t);
  const previousTemporary = f.file + '.tmp';
  await fs.writeFile(previousTemporary, 'retained previous temporary data');
  let renames = 0;
  const failure = Object.assign(new Error('EPERM: destination is locked'), { code: 'EPERM' });
  const fileSystem = { ...fs, async rename() { renames++; throw failure; } };
  await assert.rejects(recordConsoleNames(f.root, [{ hostId: 'bbb', name: 'New PS5' }], { fileSystem }), failure);
  assert.ok(renames > 1 && renames <= 5, 'Windows lock retries must be bounded');
  assert.equal(await fs.readFile(f.file, 'utf8'), f.original);
  assert.equal(await fs.readFile(previousTemporary, 'utf8'), 'retained previous temporary data');
  assert.deepEqual((await fs.readdir(f.root)).sort(), ['console-names.json', 'console-names.json.tmp']);
});

test('unchanged and empty discoveries do not write the console-name cache', async t => {
  const f = await cacheFixture(t);
  const unexpected = async () => assert.fail('An unchanged discovery must not create or rename cache files');
  const fileSystem = { ...fs, mkdir: unexpected, open: unexpected, writeFile: unexpected, rename: unexpected };
  for (const consoles of [[], [{ hostId: 'aaa', name: 'Original PS5', firmware: '13.60' }], [{ hostId: '', name: 'No ID' }], [{ hostId: 'bbb', name: '' }]]) {
    assert.equal(await recordConsoleNames(f.root, consoles, { fileSystem }), false);
  }
  assert.equal(await fs.readFile(f.file, 'utf8'), f.original);
  assert.deepEqual(await fs.readdir(f.root), ['console-names.json']);
});

test('unchanged names preserve cache bytes despite property order and earlier duplicate replies', async t => {
  const f = await cacheFixture(t);
  const original = '{"aaa":{"firmware":"13.60","name":"Original PS5"},"other":{"name":"Untouched","extra":true}}\n';
  await fs.writeFile(f.file, original);
  const unexpected = async () => assert.fail('Equivalent console names must not rewrite a restored cache');
  const fileSystem = { ...fs, mkdir: unexpected, open: unexpected, rename: unexpected };
  assert.equal(await recordConsoleNames(f.root, [
    { hostId: 'aaa', name: 'Earlier reply', firmware: '14.23' },
    { hostId: 'aaa', name: 'Original PS5', firmware: '13.60' },
  ], { fileSystem }), false);
  assert.equal(await fs.readFile(f.file, 'utf8'), original);
});

test('duplicate replies keep their last values and preserve untouched cache records', async t => {
  const f = await cacheFixture(t);
  await fs.writeFile(f.file, JSON.stringify({
    aaa: { name: 'Original PS5', firmware: '13.60', old: true },
    other: { name: 'Untouched PS5', extra: { retained: true } },
  }));
  assert.equal(await recordConsoleNames(f.root, [
    { hostId: 'aaa', name: 'Earlier PS5', firmware: '12.00' },
    { hostId: 'aaa', name: 'Final PS5', firmware: '14.23' },
  ]), true);
  assert.deepEqual(loadConsoleNames(f.root), {
    aaa: { name: 'Final PS5', firmware: '14.23' },
    other: { name: 'Untouched PS5', extra: { retained: true } },
  });
});

test('concurrent discoveries merge cache entries and use distinct temporary files', async t => {
  const f = await cacheFixture(t);
  const temporary = [];
  let release;
  let started;
  const firstRename = new Promise(resolve => { started = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const fileSystem = { ...fs, async rename(from, to) {
    temporary.push(from);
    if (temporary.length === 1) { started(); await hold; }
    return fs.rename(from, to);
  } };
  const first = recordConsoleNames(f.root, [{ hostId: 'bbb', name: 'Second PS5' }], { fileSystem });
  await firstRename;
  const second = recordConsoleNames(f.root, [{ hostId: 'ccc', name: 'Third PS5' }], { fileSystem });
  release();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(loadConsoleNames(f.root), {
    aaa: { name: 'Original PS5', firmware: '13.60' },
    bbb: { name: 'Second PS5', firmware: '' },
    ccc: { name: 'Third PS5', firmware: '' },
  });
  assert.equal(new Set(temporary).size, 2);
  assert.deepEqual(await fs.readdir(f.root), ['console-names.json']);
});

test('a failed cache write does not block the next discovery or delete the previous cache', async t => {
  const f = await cacheFixture(t);
  let renames = 0;
  const failure = Object.assign(new Error('disk error'), { code: 'EIO' });
  const fileSystem = { ...fs, async rename() { renames++; throw failure; } };
  await assert.rejects(recordConsoleNames(f.root, [{ hostId: 'bbb', name: 'Unwritten PS5' }], { fileSystem }), failure);
  assert.equal(renames, 1, 'Non-lock errors should not be retried');
  assert.equal(await fs.readFile(f.file, 'utf8'), f.original);
  assert.equal(await recordConsoleNames(f.root, [{ hostId: 'ccc', name: 'Written PS5' }]), true);
  assert.deepEqual(loadConsoleNames(f.root), {
    aaa: { name: 'Original PS5', firmware: '13.60' },
    ccc: { name: 'Written PS5', firmware: '' },
  });
  assert.deepEqual(await fs.readdir(f.root), ['console-names.json']);
});

test('cache read failures leave the original file intact', async t => {
  const f = await cacheFixture(t);
  const failure = Object.assign(new Error('EACCES: cache read denied'), { code: 'EACCES' });
  const fileSystem = { ...fs, async readFile() { throw failure; }, async rename() { assert.fail('Unreadable cache must not be replaced'); } };
  await assert.rejects(recordConsoleNames(f.root, [{ hostId: 'bbb', name: 'New PS5' }], { fileSystem }), failure);
  assert.equal(await fs.readFile(f.file, 'utf8'), f.original);
  assert.deepEqual(await fs.readdir(f.root), ['console-names.json']);
});

test('invalid cache data is preserved instead of being overwritten during discovery', async t => {
  const f = await cacheFixture(t);
  for (const original of ['{broken JSON', '[]', 'null']) {
    await fs.writeFile(f.file, original);
    await assert.rejects(recordConsoleNames(f.root, [{ hostId: 'bbb', name: 'New PS5' }]));
    assert.equal(await fs.readFile(f.file, 'utf8'), original);
    assert.deepEqual(await fs.readdir(f.root), ['console-names.json']);
  }
});
