// Mapping of the driver's flexibility choice to the exact vocabulary of the user_events contract.
const DURATION_TO_FLEX = { nein: 'noflex', '12h': 'flex_12h', '24h': 'flex_24h' };

const pool = require('../db');
const { buildUserEventPayload } = require('./builder');

// Builds the user_events payload from an already-linked (CONFIRMED) trial_session.
// AUDIT FIX: `ts` must be the REAL moment the survey was submitted (survey_submitted_at,
// set by the server in /decision or /direct-payment), NEVER the instant this packet is built.
async function buildUserEventFromTrialSession({ site, transactionId, connectorNumber, trialSessionId }) {
  const [rows] = await pool.query(
    `SELECT survey_submitted_at, experimental_group, identity_type, message_shown, duration_range, soc, battery_capacity, site AS session_site
     FROM trial_sessions WHERE session_id = ?`,
    [trialSessionId]
  );

  if (rows.length === 0) {
    throw new Error(`trial_session not found: ${trialSessionId}`);
  }

  const row = rows[0];
  if (!row.survey_submitted_at) {
    throw new Error(
      `trial_session ${trialSessionId} has no survey_submitted_at recorded; a reliable ts cannot be built`
    );
  }

  const isSkip = row.experimental_group === 'skipped';
  const flex = DURATION_TO_FLEX[row.duration_range] || 'noflex';

  return buildUserEventPayload({
    site: site || row.session_site || 'plb',
    transactionId: Number(transactionId),
    connectorNumber,
    skip: isSkip,
    group: isSkip ? null : row.experimental_group,
    identity: isSkip || row.identity_type === 'random' ? null : row.identity_type, // 'random' = identity question not shown
    framing: isSkip ? null : row.message_shown,
    flex,
    soc: row.soc !== null && row.soc !== undefined ? Number(row.soc) : null,
    capacity: row.battery_capacity !== null && row.battery_capacity !== undefined ? Number(row.battery_capacity) : null,
    ts: new Date(row.survey_submitted_at).toISOString(),
  });
}

module.exports = { buildUserEventFromTrialSession, DURATION_TO_FLEX };
