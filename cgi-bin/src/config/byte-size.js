'use strict';

const { error } = require('./errors.js');

// Internal file syntax only. K/M/G are binary multiples; keep the applied
// collector policy numeric. Reject partial parses, fractional bytes and
// overflow rather than silently choosing a different protection threshold.
function parseByteSize(value) {
  let bytes = value;
  if (typeof value === 'string') {
    const match = /^([0-9]+)\s*([KMG])?$/i.exec(value.trim());
    if (match) {
      const amount = Number(match[1]);
      const power = { K: 1, M: 2, G: 3 }[(match[2] || '').toUpperCase()] || 0;
      bytes = Number.isSafeInteger(amount) ? amount * (1024 ** power) : NaN;
    } else bytes = NaN;
  }
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw error('SETTINGS_INVALID', 'Byte 한도는 양의 정수 또는 "512M", "2G" 형식이어야 합니다. K/M/G는 1024 기준입니다.');
  }
  return bytes;
}

module.exports = { parseByteSize };
