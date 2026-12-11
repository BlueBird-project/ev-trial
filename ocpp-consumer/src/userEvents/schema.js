// Schema of the `user_events` publication contract (confirmed by Jorit, updated 2026-12-09).
// Documented fields: v, id, ts, transaction_id, skip, group, identity, framing, flex, soc, capacity.
// `id` must be `<site>_cs_c<n>_ui_event`, exactly matching the final segment of the publish topic
// (`bluebird/<site>/user_events/ui/<site>_cs_c<n>_ui_event`) — this is a correction from the
// earlier assumption that `id` reused the `_session` suffix from the incoming OCPP contract.
//
// Conditional fields (2026-12-09): when `skip === true`, `flex`/`group`/`identity`/`framing` must
// be COMPLETELY ABSENT from the payload (not null, not omitted-but-present-as-null: simply not a
// key at all). When `skip` is false/absent, `flex` is required and the others are optional, each
// validated against the known EWH vocabulary (identity/group/framing enums below).
const REQUIRED_FIELDS = ['v', 'id', 'ts', 'transaction_id'];
const OPTIONAL_FIELDS = ['skip', 'group', 'identity', 'framing', 'flex', 'soc', 'capacity'];
const FLEX_VALUES = ['noflex', 'flex_12h', 'flex_24h'];
const IDENTITY_VALUES = ['growth', 'safety'];
const GROUP_VALUES = ['control', 'green_assigned', 'tech_assigned'];
const FRAMING_VALUES = ['promotion', 'prevention'];
// Site is a free label (not an enum in the DB), but the outgoing id must still follow the exact
// `<site>_cs_c<n>_ui_event` shape so it matches the topic's final segment.
const SESSION_ID_REGEX = /^([a-z0-9]+)_cs_c(\d+)_ui_event$/;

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
  if (payload.skip !== undefined && typeof payload.skip !== 'boolean') {
    return { valid: false, reason: 'invalid_skip' };
  }

  const isSkip = payload.skip === true;

  if (isSkip) {
    // When skip=true, flex/group/identity/framing must be completely absent (Jorit, 2026-12-09).
    for (const field of ['flex', 'group', 'identity', 'framing']) {
      if (payload[field] !== undefined) {
        return { valid: false, reason: `unexpected_field_with_skip:${field}` };
      }
    }
  } else {
    if (!FLEX_VALUES.includes(payload.flex)) {
      return { valid: false, reason: 'invalid_flex' };
    }
    if (payload.group !== undefined && payload.group !== null && !GROUP_VALUES.includes(payload.group)) {
      return { valid: false, reason: 'invalid_group' };
    }
    if (payload.identity !== undefined && payload.identity !== null && !IDENTITY_VALUES.includes(payload.identity)) {
      return { valid: false, reason: 'invalid_identity' };
    }
    if (payload.framing !== undefined && payload.framing !== null && !FRAMING_VALUES.includes(payload.framing)) {
      return { valid: false, reason: 'invalid_framing' };
    }
  }

  if (payload.soc !== undefined && payload.soc !== null && typeof payload.soc !== 'number') {
    return { valid: false, reason: 'invalid_soc' };
  }
  if (payload.capacity !== undefined && payload.capacity !== null && typeof payload.capacity !== 'number') {
    return { valid: false, reason: 'invalid_capacity' };
  }

  return { valid: true };
}

module.exports = {
  validateUserEvent,
  REQUIRED_FIELDS,
  OPTIONAL_FIELDS,
  FLEX_VALUES,
  IDENTITY_VALUES,
  GROUP_VALUES,
  FRAMING_VALUES,
  SESSION_ID_REGEX,
};
