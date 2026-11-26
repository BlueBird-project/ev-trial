const test = require('node:test');
const assert = require('node:assert/strict');
const { DURATION_TO_FLEX } = require('../src/userEvents/fromTrialSession');

test('DURATION_TO_FLEX mapea exactamente los 3 valores de duration_range del frontend', () => {
  assert.equal(DURATION_TO_FLEX.nein, 'noflex');
  assert.equal(DURATION_TO_FLEX['12h'], 'flex_12h');
  assert.equal(DURATION_TO_FLEX['24h'], 'flex_24h');
});

test('DURATION_TO_FLEX no mapea valores desconocidos (undefined, no se inventa un flex)', () => {
  assert.equal(DURATION_TO_FLEX.skipped, undefined);
  assert.equal(DURATION_TO_FLEX.unknown, undefined);
});
