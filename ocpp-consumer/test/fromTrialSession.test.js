const test = require('node:test');
const assert = require('node:assert/strict');
const { DURATION_TO_FLEX } = require('../src/userEvents/fromTrialSession');

test('DURATION_TO_FLEX maps exactly the 3 duration_range values from the frontend', () => {
  assert.equal(DURATION_TO_FLEX.nein, 'noflex');
  assert.equal(DURATION_TO_FLEX['12h'], 'flex_12h');
  assert.equal(DURATION_TO_FLEX['24h'], 'flex_24h');
});

test('DURATION_TO_FLEX does not map unknown values (undefined, no flex is invented)', () => {
  assert.equal(DURATION_TO_FLEX.skipped, undefined);
  assert.equal(DURATION_TO_FLEX.unknown, undefined);
});
