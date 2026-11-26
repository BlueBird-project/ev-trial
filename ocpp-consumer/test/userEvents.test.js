const test = require('node:test');
const assert = require('node:assert/strict');
const { validateUserEvent } = require('../src/userEvents/schema');
const { buildUserEventPayload, topicForUserEvent } = require('../src/userEvents/builder');

test('buildUserEventPayload genera un payload válido con campos completos', () => {
  const payload = buildUserEventPayload({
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
  assert.equal(payload.id, 'plb_cs_c1_session');
  assert.equal(payload.transaction_id, 4711);
  assert.equal(payload.flex, 'flex_24h');
  assert.equal(validateUserEvent(payload).valid, true);
});

test('buildUserEventPayload funciona con solo los campos obligatorios (flujo "skip")', () => {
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

test('rechaza un valor de flex no contemplado en el contrato', () => {
  assert.throws(() => {
    buildUserEventPayload({ transactionId: 1, connectorNumber: 1, flex: 'flexible_24h', ts: '2026-09-23T10:50:00Z' });
  }, /inválido/);
});

test('rechaza transaction_id no entero (consistencia con el contrato de suscripción OCPP)', () => {
  const result = validateUserEvent({
    v: 1,
    id: 'plb_cs_c1_session',
    ts: new Date().toISOString(),
    transaction_id: 4711.5,
    flex: 'noflex',
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'invalid_transaction_id');
});

// Regresión de la auditoría de timestamps (2026-11-19): ts ya NO puede inferirse automáticamente.
test('buildUserEventPayload exige ts explícito y rechaza su ausencia (no se adivina "ahora")', () => {
  assert.throws(() => {
    buildUserEventPayload({ transactionId: 1, connectorNumber: 1, flex: 'noflex' });
  }, /requiere 'ts' explícito/);
});

test('buildUserEventPayload conserva literalmente el ts recibido (no lo recalcula)', () => {
  const originalTs = '2026-01-15T08:30:00Z';
  const payload = buildUserEventPayload({ transactionId: 1, connectorNumber: 1, flex: 'noflex', ts: originalTs });
  assert.equal(payload.ts, originalTs);
});

test('rechaza transaction_id ausente', () => {
  const result = validateUserEvent({ v: 1, id: 'plb_cs_c1_session', ts: new Date().toISOString(), flex: 'noflex' });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'missing_field:transaction_id');
});

test('rechaza un id de conector fuera de rango (C1-C4)', () => {
  const result = validateUserEvent({
    v: 1,
    id: 'plb_cs_c9_session',
    ts: new Date().toISOString(),
    transaction_id: 1,
    flex: 'noflex',
  });
  assert.equal(result.valid, false);
  assert.equal(result.reason, 'invalid_id');
});

test('rechaza campos no documentados en el contrato', () => {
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

test('topicForUserEvent genera el topic correcto por conector', () => {
  assert.equal(topicForUserEvent(3), 'bluebird/plb/user_events/ui/plb_cs_c3_ui_event');
});
