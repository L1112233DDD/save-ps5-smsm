const test = require('node:test');
const assert = require('node:assert');
const { patchUrls, installerName, PATCH_SCRIPT, SCRIPT } = require('../electron/smsm_auto_update.cjs');

test('small update files sit next to the release installer', () => {
  const urls = patchUrls('https://github.com/L1112233DDD/save-ps5-smsm/releases/download/v1.2.3/Save-PS5-SMSM-1.2.3-win-x64.msi');
  assert.deepStrictEqual(urls, {
    manifest: 'https://github.com/L1112233DDD/save-ps5-smsm/releases/download/v1.2.3/Save-PS5-SMSM-1.2.3-app.json',
    zip: 'https://github.com/L1112233DDD/save-ps5-smsm/releases/download/v1.2.3/Save-PS5-SMSM-1.2.3-app.zip',
    version: '1.2.3',
  });
  assert.strictEqual(patchUrls('https://example.com/Save-PS5-SMSM-1.2.3-win-x64.msi'), null);
  assert.strictEqual(installerName('https://github.com/a/b/releases/download/v1/Save-PS5-SMSM-1.2.3-win-x64.msi'), 'Save-PS5-SMSM-1.2.3-win-x64.msi');
});

test('update scripts run hidden and keep a way back', () => {
  assert.match(SCRIPT, /\/qn/);
  assert.doesNotMatch(SCRIPT, /\/passive/);
  assert.match(PATCH_SCRIPT, /\.old/);
  assert.match(PATCH_SCRIPT, /app\.asar/);
});
