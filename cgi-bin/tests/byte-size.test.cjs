'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseByteSize } = require('../src/config/byte-size.js');
const { defaultSettings } = require('../src/config/settings-loader.js');
const { validateSettings } = require('../src/config/settings-validator.js');
const { refreshLsPolicy } = require('../src/collector/ls-runtime.js');

test('byte quantities accept whole bytes and case-insensitive binary K/M/G', () => {
  for (const [input, expected] of [[1, 1], [1024, 1024], ['4096', 4096], ['1K', 1024],
    ['512M', 536870912], ['2G', 2147483648], [' 16k ', 16384], ['3 m', 3145728],
    ['0002g', 2147483648], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ['9007199254740991', Number.MAX_SAFE_INTEGER], ['8388607G', 9007198180999168]]) {
    assert.equal(parseByteSize(input), expected, String(input));
  }
});

test('invalid, fractional and overflowing byte limits are rejected without a partial parse', () => {
  for (const input of [0, -1, 1.5, NaN, Infinity, null, true, {}, [], undefined,
    '', ' ', '0G', '-1M', '+1G', '1.5G', '1Gjunk', '1e3', '2T', '512MB', 'K',
    '1 024K', '1G\0', '8388608G', '8796093022208K', '9007199254740992',
    '9007199254740993', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseByteSize(input), { code: 'SETTINGS_INVALID' }, String(input));
  }
});

test('settings retain units, native policy gets bytes, and percent remains numeric-only', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbus-byte-units-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'conf.d'));
  const value = defaultSettings();
  value.ls.diskProtection = { ...value.ls.diskProtection, mode: 'bytes', limit: '2G', enabled: true };
  assert.equal(validateSettings(value).ls.diskProtection.limit, '2G');
  const file = path.join(root, 'conf.d/settings.json');
  fs.writeFileSync(file, JSON.stringify(value));
  refreshLsPolicy(root);
  const policy = JSON.parse(fs.readFileSync(path.join(root, 'conf.d/go-collector.json')));
  assert.equal(policy.diskProtection.limit, 2147483648);
  assert.equal(typeof policy.diskProtection.limit, 'number');
  assert.equal(JSON.parse(fs.readFileSync(file)).ls.diskProtection.limit, '2G');
  value.ls.diskProtection.mode = 'percent';
  for (const limit of ['2G', '90']) {
    value.ls.diskProtection.limit = limit;
    assert.throws(() => validateSettings(value), { code: 'SETTINGS_INVALID' });
  }
  value.ls.diskProtection.limit = 90;
  assert.equal(validateSettings(value).ls.diskProtection.limit, 90);
});
