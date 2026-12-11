// Structural validation according to EWH's onboarding MQTT contract:
// { v, id: "<site>_cs_c<n>_session", ts (ISO 8601 UTC), event: started|stopped|issue, transaction_id, reason?, issue?, info? }
// Multi-site (Jorit, 2026-12-09 meeting): `<site>` is a free label ('plb' today, 'ewh' upcoming),
// and `<n>` is no longer capped at 1-4 — connector numbers are only unique WITHIN a site, so a
// bare number here is meaningless without the site it came with.
const REQUIRED_FIELDS = ['v', 'id', 'ts', 'event', 'transaction_id'];
const VALID_EVENTS = ['started', 'stopped', 'issue'];
const CONNECTOR_SESSION_ID_REGEX = /^([a-z0-9]+)_cs_c(\d+)_session$/;

function validatePayload(rawMessage) {
  let parsed;
  try {
    parsed = JSON.parse(rawMessage);
  } catch (err) {
    return { valid: false, reason: 'invalid_json' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { valid: false, reason: 'not_an_object' };
  }

  for (const field of REQUIRED_FIELDS) {
    if (parsed[field] === undefined || parsed[field] === null) {
      return { valid: false, reason: `missing_field:${field}` };
    }
  }

  if (!VALID_EVENTS.includes(parsed.event)) {
    return { valid: false, reason: 'unknown_event_type' };
  }

  if (typeof parsed.transaction_id !== 'number' || !Number.isFinite(parsed.transaction_id)) {
    return { valid: false, reason: 'invalid_transaction_id' };
  }

  if (typeof parsed.ts !== 'string' || Number.isNaN(Date.parse(parsed.ts))) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  const connectorMatch = typeof parsed.id === 'string' ? parsed.id.match(CONNECTOR_SESSION_ID_REGEX) : null;

  return {
    valid: true,
    schemaVersion: parsed.v,
    sessionId: parsed.id,
    site: connectorMatch ? connectorMatch[1] : null,
    connectorNumber: connectorMatch ? Number(connectorMatch[2]) : null,
    eventType: parsed.event,
    transactionId: parsed.transaction_id,
    timestamp: parsed.ts,
    // Full payload (includes optional reason/issue/info) for forwarding/persistence; not logged as-is.
    raw: parsed,
  };
}

module.exports = { validatePayload };
