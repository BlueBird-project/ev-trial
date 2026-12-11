// Pure `user_events` payload builder. Performs no I/O (neither MQTT nor MySQL): makes unit testing easier.
const { validateUserEvent } = require('./schema');

// AUDIT FIX (2026-11-19): `ts` NO LONGER has a default value ("now"). Jorit's contract requires
// `ts` to be the REAL moment the survey was submitted (trial_sessions.survey_submitted_at),
// never the instant the MQTT packet is built (which can happen minutes/hours later, after
// correlation with the OCPP event). Omitting `ts` is now an explicit error, not a guessed value.
//
// 2026-12-09 (Jorit): `id` must be `<site>_cs_c<n>_ui_event` (site is no longer hardcoded to
// 'plb'), and when `skip === true`, `flex`/`group`/`identity`/`framing` must be COMPLETELY OMITTED
// from the payload, not just left null.
function buildUserEventPayload({ site, transactionId, connectorNumber, skip, group, identity, framing, flex, soc, capacity, ts }) {
  if (!ts) {
    throw new Error(
      "buildUserEventPayload requires an explicit 'ts' (actual survey submission time); a default value is not allowed"
    );
  }
  const siteCode = (site || 'plb').toLowerCase();

  const payload = {
    v: 1,
    id: `${siteCode}_cs_c${connectorNumber}_ui_event`,
    ts,
    transaction_id: transactionId,
  };

  if (skip !== undefined) payload.skip = skip;

  if (skip !== true) {
    // flex is required whenever the driver did NOT skip the survey.
    payload.flex = flex;
    if (group !== undefined && group !== null) payload.group = group;
    if (identity !== undefined && identity !== null) payload.identity = identity;
    if (framing !== undefined && framing !== null) payload.framing = framing;
  }
  // When skip === true, flex/group/identity/framing are intentionally never set on the payload at all.

  if (soc !== undefined && soc !== null) payload.soc = soc;
  if (capacity !== undefined && capacity !== null) payload.capacity = capacity;

  const result = validateUserEvent(payload);
  if (!result.valid) {
    throw new Error(`Invalid user_event payload (${result.reason})`);
  }

  return payload;
}

function topicForUserEvent(site, connectorNumber) {
  const siteCode = (site || 'plb').toLowerCase();
  return `bluebird/${siteCode}/user_events/ui/${siteCode}_cs_c${connectorNumber}_ui_event`;
}

module.exports = { buildUserEventPayload, topicForUserEvent };
