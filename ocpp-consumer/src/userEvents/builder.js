// Pure `user_events` payload builder. Performs no I/O (neither MQTT nor MySQL): makes unit testing easier.
const { validateUserEvent } = require('./schema');

// AUDIT FIX (2026-11-19): `ts` NO LONGER has a default value ("now"). Jorit's contract requires
// `ts` to be the REAL moment the survey was submitted (trial_sessions.survey_submitted_at),
// never the instant the MQTT packet is built (which can happen minutes/hours later, after
// correlation with the OCPP event). Omitting `ts` is now an explicit error, not a guessed value.
function buildUserEventPayload({ transactionId, connectorNumber, skip, group, identity, framing, flex, soc, capacity, ts }) {
  if (!ts) {
    throw new Error(
      "buildUserEventPayload requires an explicit 'ts' (actual survey submission time); a default value is not allowed"
    );
  }

  const payload = {
    v: 1,
    id: `plb_cs_c${connectorNumber}_session`,
    ts,
    transaction_id: transactionId,
    flex,
  };

  if (skip !== undefined) payload.skip = skip;
  if (group !== undefined && group !== null) payload.group = group;
  if (identity !== undefined && identity !== null) payload.identity = identity;
  if (framing !== undefined && framing !== null) payload.framing = framing;
  if (soc !== undefined && soc !== null) payload.soc = soc;
  if (capacity !== undefined && capacity !== null) payload.capacity = capacity;

  const result = validateUserEvent(payload);
  if (!result.valid) {
    throw new Error(`Invalid user_event payload (${result.reason})`);
  }

  return payload;
}

function topicForUserEvent(connectorNumber) {
  return `bluebird/plb/user_events/ui/plb_cs_c${connectorNumber}_ui_event`;
}

module.exports = { buildUserEventPayload, topicForUserEvent };
