// CORRELATION — rewritten per Jorit's rules confirmed in the 2026-12-09 meeting.
//
// Rules (from Jorit, for the upcoming EWH trials):
// 1. The OCPP `started` event is the correlation anchor (unchanged).
// 2. Find surveys submitted within the PRECEDING FIVE MINUTES of the `started` event's timestamp
//    (`trial_sessions.survey_submitted_at`, never the simulated `payment_confirmed_at` — "real
//    payment occurs outside our application" in production).
// 3. Match using BOTH `site` and `connector_number` (multi-site, 2026-12-09): a survey from site
//    'plb' connector 1 must never match an OCPP event from site 'ewh' connector 1, even though the
//    bare connector number is the same.
// 4. If multiple surveys qualify, automatically pick the MOST RECENTLY submitted one as the single
//    best candidate (no longer flagged `ambiguous` merely for having more than one candidate in the
//    window) — but ALL candidates within the window are still recorded for transparency/audit.
// 5. The association is still NEVER auto-confirmed: it is always left as `suggested`, pending
//    manual confirmation from the admin panel, exactly as before. Nothing is released
//    (no `user_events` publication, no charging control) while `suggested`.
//
// `trial_sessions.charge_link_status` is checked for `'none'` OR `'awaiting_charge_start'` (not
// only the latter): in production there is no real payment step inside this app, so a survey must
// become a correlation candidate as soon as it is submitted, not only after the local demo's
// simulated payment sets `awaiting_charge_start`. The local demo payment flow is unchanged and
// still works exactly as before (see backend/src/server.ts `/api/sessions/:id/payment`).
const logger = require('./logger');

const CORRELATION_WINDOW_MINUTES = 5;

async function attemptCorrelation(connection, event) {
  if (event.eventType !== 'started') return; // only makes sense to evaluate candidates when the transaction starts
  if (event.connectorNumber == null) return; // without an identified connector there is nothing to correlate

  const site = event.site || 'plb';

  const [existingLink] = await connection.query(
    'SELECT id FROM charging_session_links WHERE transaction_id = ?',
    [String(event.transactionId)]
  );
  if (existingLink.length > 0) return; // already evaluated (idempotent): not re-evaluated on retries/duplicates

  // Candidates: same site + connector, survey submitted in the 5 minutes immediately BEFORE the
  // OCPP 'started' timestamp (never after — a survey submitted after charging already started
  // cannot be the one that triggered it), not already linked elsewhere.
  const [candidates] = await connection.query(
    `SELECT session_id, survey_submitted_at FROM trial_sessions
     WHERE site = ? AND charger_number = ?
       AND charge_link_status IN ('none', 'awaiting_charge_start')
       AND survey_submitted_at IS NOT NULL
       AND survey_submitted_at <= ?
       AND survey_submitted_at >= DATE_SUB(?, INTERVAL ${CORRELATION_WINDOW_MINUTES} MINUTE)
     ORDER BY survey_submitted_at DESC`,
    [site, event.connectorNumber, new Date(event.timestamp), new Date(event.timestamp)]
  );

  if (candidates.length === 0) {
    logger.info('Transaction with no candidate survey within the 5-minute window (no correspondence is invented)', {
      transactionId: event.transactionId,
      site,
      connectorNumber: event.connectorNumber,
    });
    return;
  }

  // Best candidate = most recently submitted survey in the window (Jorit's rule). All candidates
  // in the window are still recorded below for manual review/audit, even though only the best one
  // becomes the suggested trial_session_id.
  const best = candidates[0];
  const trialSessionId = best.session_id;

  await connection.query(
    `INSERT INTO charging_session_links (trial_session_id, transaction_id, charger_number, site, link_status, candidate_count)
     VALUES (?, ?, ?, ?, 'suggested', ?)`,
    [trialSessionId, String(event.transactionId), event.connectorNumber, site, candidates.length]
  );

  for (const candidate of candidates) {
    await connection.query(
      `INSERT IGNORE INTO charging_session_link_candidates (transaction_id, trial_session_id) VALUES (?, ?)`,
      [String(event.transactionId), candidate.session_id]
    );
  }

  await connection.query(`UPDATE trial_sessions SET charge_link_status = 'suggested' WHERE session_id = ?`, [
    trialSessionId,
  ]);

  if (candidates.length > 1) {
    logger.info('Multiple candidates in the 5-minute window; most recently submitted survey auto-selected as best match (pending manual confirmation)', {
      transactionId: event.transactionId,
      site,
      connectorNumber: event.connectorNumber,
      candidateCount: candidates.length,
      selectedTrialSessionId: trialSessionId,
    });
  } else {
    logger.info('Single candidate suggested (pending manual confirmation)', {
      transactionId: event.transactionId,
      site,
      connectorNumber: event.connectorNumber,
    });
  }
}

module.exports = { attemptCorrelation, CORRELATION_WINDOW_MINUTES };

