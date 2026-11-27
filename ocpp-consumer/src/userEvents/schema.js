// Schema of the `user_events` publication contract (official, confirmed by Jorit).
// Documented fields: v, id, ts, transaction_id, skip, group, identity, framing, flex, soc, capacity.
// IMPORTANT NOTE: the exact requiredness of each optional field (skip/group/identity/framing/soc/capacity)
// has NOT been confirmed by Jorit in the text received so far. This implementation explicitly and
// provisionally assumes they are optional (nullable) except for v/id/ts/transaction_id/flex. If Jorit
// confirms a different requiredness rule, only REQUIRED_FIELDS/OPTIONAL_FIELDS below need to be adjusted.
const REQUIRED_FIELDS = ['v', 'id', 'ts', 'transaction_id', 'flex'];
const OPTIONAL_FIELDS = ['skip', 'group', 'identity', 'framing', 'soc', 'capacity'];
const FLEX_VALUES = ['noflex', 'flex_12h', 'flex_24h'];
const SESSION_ID_REGEX = /^plb_cs_c([1-4])_session$/;

function validateUserEvent(payload) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { valid: false, reason: 'not_an_object' };
  }

  for (const field of REQUIRED_FIELDS) {
    if (payload[field] === undefined || payload[field] === null) {
      return { valid: false, reason: `missing_field:${field}` };
    }
  }

  for (const field of Object.keys(payload)) {
    if (!REQUIRED_FIELDS.includes(field) && !OPTIONAL_FIELDS.includes(field)) {
      return { valid: false, reason: `unexpected_field:${field}` };
    }
  }

  if (typeof payload.v !== 'number') return { valid: false, reason: 'invalid_v' };
  if (typeof payload.id !== 'string' || !SESSION_ID_REGEX.test(payload.id)) {
    return { valid: false, reason: 'invalid_id' };
  }
  if (typeof payload.ts !== 'string' || Number.isNaN(Date.parse(payload.ts))) {
    return { valid: false, reason: 'invalid_ts' };
  }
  if (typeof payload.transaction_id !== 'number' || !Number.isInteger(payload.transaction_id)) {
    // The subscription contract (OCPP Manager) always uses integers (e.g. 4711); the same is required here
    // to keep consistency between both sides of the contract.
    return { valid: false, reason: 'invalid_transaction_id' };
  }
  if (!FLEX_VALUES.includes(payload.flex)) {
    return { valid: false, reason: 'invalid_flex' };
  }
  if (payload.skip !== undefined && typeof payload.skip !== 'boolean') {
    return { valid: false, reason: 'invalid_skip' };
  }
  if (payload.group !== undefined && payload.group !== null && typeof payload.group !== 'string') {
    return { valid: false, reason: 'invalid_group' };
  }
  if (payload.identity !== undefined && payload.identity !== null && typeof payload.identity !== 'string') {
    return { valid: false, reason: 'invalid_identity' };
  }
  if (payload.framing !== undefined && payload.framing !== null && typeof payload.framing !== 'string') {
    return { valid: false, reason: 'invalid_framing' };
  }
  if (payload.soc !== undefined && payload.soc !== null && typeof payload.soc !== 'number') {
    return { valid: false, reason: 'invalid_soc' };
  }
  if (payload.capacity !== undefined && payload.capacity !== null && typeof payload.capacity !== 'number') {
    return { valid: false, reason: 'invalid_capacity' };
  }

  return { valid: true };
}

module.exports = { validateUserEvent, REQUIRED_FIELDS, OPTIONAL_FIELDS, FLEX_VALUES, SESSION_ID_REGEX };
