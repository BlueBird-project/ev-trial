const test = require('node:test');
const assert = require('node:assert/strict');
const { buildNotification } = require('../src/notifications/templates');
const { shortHash } = require('../src/notifications/mailer');

test('buildNotification genera asunto y cuerpo para cada tipo documentado', () => {
  for (const type of ['session_started', 'session_stopped', 'session_issue']) {
    const { subject, text } = buildNotification(type);
    assert.ok(subject.length > 0);
    assert.ok(text.length > 0);
  }
});

test('buildNotification rechaza un tipo desconocido', () => {
  assert.throws(() => buildNotification('unknown_type'));
});

test('shortHash nunca expone el email en claro y es determinista', () => {
  const a = shortHash('driver@example.com');
  const b = shortHash('driver@example.com');
  const c = shortHash('other@example.com');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.ok(!a.includes('@'));
});
