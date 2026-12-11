const test = require('node:test');
const assert = require('node:assert/strict');
const { validateUserEvent } = require('../src/userEvents/schema');
const { buildUserEventPayload, topicForUserEvent } = require('../src/userEvents/builder');

test('buildUserEventPayload generates a valid payload with all fields', () => {
  const payload = buildUserEventPayload({
    site: 'plb',
    transactionId: 4711,
    connectorNumber: 1,
    skip: false,
    group: 'green_assigned',
    identity: 'growth',
    framing: 'promotion',
    flex: 'flex_24h',
    soc: 55,
    capacity: 64,
    ts: '2026-09-23T10:55:40Z',
  });

  assert.equal(payload.v, 1);
  assert.equal(payload.id, 'plb_cs_c1_ui_event');
  assert.equal(payload.transaction_id, 4711);
  assert.equal(payload.flex, 'flex_24h');
  assert.equal(validateUserEvent(payload).valid, true);
});

test('buildUserEventPayload uses the given site in the id (multi-site, Jorit 2026-12-09)', () => {
  const payload = buildUserEventPayload({
    site: 'ewh',
    transactionId: 4713,
    connectorNumber: 2,
    flex: 'noflex',
    ts: '2026-09-23T10:55:40Z',
  });
  assert.equal(payload.id, 'ewh_cs_c2_ui_event');
  assert.equal(validateUserEvent(payload).valid, true);
});

test('buildUserEventPayload works with only the required fields ("skip" flow)', () => {
  const payload = buildUserEventPayload({
    transactionId: 4712,
    connectorNumber: 2,
    skip: true,
    flex: 'noflex',
    ts: '2026-09-23T10:50:00Z',
  });

  assert.equal(validateUserEvent(payload).valid, true);
  assert.equal(payload.group, undefined);
  assert.equal(payload.soc, undefined);
});

test('buildUserEventPayload completely omits flex/group/identity/framing when skip=true (Jorit 2026-12-09)', () => {
  const payload = buildUserEventPayload({
    transactionId: 4714,
    connectorNumber: 1,
    skip: true,
    flex: 'noflex',
    group: 'control',
    identity: 'growth',
    framing: 'promotion',
    ts: '2026-09-23T10:50:00Z',
  });

  assert.equal('flex' in payload, false);
  assert.equal('group' in payload, false);
  assert.equal('identity' in payload, false);
  assert.equal('framing' in payload, false);
  assert.equal(validateUserEvent(payload).valid, true);
});

test('rejects a flex value not covered by the contract', () => {
  assert.throws(() => {
    buildUserEventPayload({ transactionId: 1, connectorNumber: 1, flex: 'flexible_24h', ts: '2026-09-23T10:50:00Z' });
  }, /Invalid/);
});

test('rejects a non-integer transaction_id (consistency with the OCPP subscription contract)', () => {
  const result = validateUserEvent({
    v: 1,
    id: 'plb_cs_c1_ui_event',
    ts: new Date().toISOString(),
    transaction_id: 4711.5,
    flex: 'noflex',
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'invalid_transaction_id');
});

// Regression from the timestamp audit (2026-11-19): ts can no longer be inferred automatically.
test('buildUserEventPayload requires an explicit ts and rejects its absence (does not guess "now")', () => {
  assert.throws(() => {
    buildUserEventPayload({ transactionId: 1, connectorNumber: 1, flex: 'noflex' });
  }, /requires an explicit 'ts'/);
});

test('buildUserEventPayload keeps the received ts literally (does not recompute it)', () => {
  const originalTs = '2026-01-15T08:30:00Z';
  const payload = buildUserEventPayload({ transactionId: 1, connectorNumber: 1, flex: 'noflex', ts: originalTs });
  assert.equal(payload.ts, originalTs);
});

test('rejects a missing transaction_id', () => {
  const result = validateUserEvent({ v: 1, id: 'plb_cs_c1_session', ts: new Date().toISOString(), flex: 'noflex' });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'missing_field:transaction_id');
});

test('accepts a connector number beyond the old C1-C4 cap (multi-site, no longer range-limited)', () => {
  const result = validateUserEvent({
    v: 1,
    id: 'plb_cs_c9_ui_event',
    ts: new Date().toISOString(),
    transaction_id: 1,
    flex: 'noflex',
  });
  assert.equal(result.valid, true);
});

test('rejects an id with the old _session suffix (contract now requires _ui_event)', () => {
  const result = validateUserEvent({
    v: 1,
    id: 'plb_cs_c1_session',
    ts: new Date().toISOString(),
    transaction_id: 1,
    flex: 'noflex',
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'invalid_id');
});

test('rejects fields not documented in the contract', () => {
  const result = validateUserEvent({
    v: 1,
    id: 'plb_cs_c1_session',
    ts: new Date().toISOString(),
    transaction_id: 1,
    flex: 'noflex',
    unexpected_field: 'oops',
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'unexpected_field:unexpected_field');
});

test('topicForUserEvent generates the correct topic per site/connector', () => {
  assert.equal(topicForUserEvent('plb', 3), 'bluebird/plb/user_events/ui/plb_cs_c3_ui_event');
  assert.equal(topicForUserEvent('ewh', 2), 'bluebird/ewh/user_events/ui/ewh_cs_c2_ui_event');
});
