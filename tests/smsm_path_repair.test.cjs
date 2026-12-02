const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const os = require('node:os');
const { garbled, garbledTwins } = require('../electron/smsm_path_repair.cjs');

test('finds the garbled twin of an Arabic folder name', () => {
  assert.strictEqual(garbled('المستندات'), 'ط§ظ„ظ…ط³طھظ†ط¯ط§طھ');
  const base = path.join(os.tmpdir(), 'smsm-test');
  const twins = garbledTwins(path.join(base, 'المستندات', 'GarlicTransfer'));
  assert.strictEqual(twins.length, 1);
  assert.strictEqual(twins[0].real, path.join(base, 'المستندات'));
  assert.strictEqual(twins[0].twin, path.join(base, 'ط§ظ„ظ…ط³طھظ†ط¯ط§طھ'));
  assert.deepStrictEqual(garbledTwins(path.join(base, 'Documents', 'GarlicTransfer')), []);
});
