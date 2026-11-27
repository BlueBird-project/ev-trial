// Phase 3 — CONSERVATIVE correlation between surveys (trial_sessions) and OCPP transactions.
//
// Guiding principle (explicit, non-negotiable): the current EWH contract does not include any
// identifier shared between the survey and the real charger transaction. Therefore,
// matching by charger_number + being "awaiting" is NOT sufficient proof of correspondence.
// This function NEVER marks a link as 'confirmed' automatically: at most it proposes
// ('suggested') a single candidate for human review, or records 'ambiguous'/'unmatched'.
// The definitive resolution of how to correlate unambiguously is the pending decision OP-38.
//
// Note (2026-11-26, Charger Management): this query looks for candidates ONLY by
// `charger_number` (= global connector_number), without knowing which physical charger the
// survey came from. That's why `backend/src/chargerRoutes.ts` (assertNoActiveConnectorCollision)
// prevents creating or activating two different chargers with the same connector_number: if that
// happened, this function would unknowingly mix surveys from different chargers. See
// docs/PENDING_DECISIONS.md item 12.
const logger = require('./logger');

async function attemptCorrelation(connection, event) {
  if (event.eventType !== 'started') return; // only makes sense to evaluate candidates when the transaction starts
  if (event.connectorNumber == null) return; // without an identified connector there is nothing to correlate

  const [existingLink] = await connection.query(
    'SELECT id FROM charging_session_links WHERE transaction_id = ?',
    [String(event.transactionId)]
  );
  if (existingLink.length > 0) return; // already evaluated (idempotent): not re-evaluated on retries/duplicates

  const [candidates] = await connection.query(
    `SELECT session_id FROM trial_sessions
     WHERE charger_number = ? AND charge_link_status = 'awaiting_charge_start'
     ORDER BY payment_confirmed_at ASC`,
    [event.connectorNumber]
  );

  if (candidates.length === 0) {
    logger.info('Transaction with no candidate survey (no correspondence is invented)', {
      transactionId: event.transactionId,
      connectorNumber: event.connectorNumber,
    });
    return;
  }

  if (candidates.length === 1) {
    const trialSessionId = candidates[0].session_id;
    await connection.query(
      `INSERT INTO charging_session_links (trial_session_id, transaction_id, charger_number, link_status, candidate_count)
       VALUES (?, ?, ?, 'suggested', 1)`,
      [trialSessionId, String(event.transactionId), event.connectorNumber]
    );
    await connection.query(`UPDATE trial_sessions SET charge_link_status = 'suggested' WHERE session_id = ?`, [
      trialSessionId,
    ]);
    logger.info('Single candidate suggested (pending manual confirmation)', {
      transactionId: event.transactionId,
      connectorNumber: event.connectorNumber,
    });
    return;
  }

  // More than one simultaneous candidate for the same connector: genuine ambiguity. No guessing which
  // one it is; ALL candidates are recorded for manual review, with no definitive trial_session_id.
  await connection.query(
    `INSERT INTO charging_session_links (trial_session_id, transaction_id, charger_number, link_status, candidate_count)
     VALUES (NULL, ?, ?, 'ambiguous', ?)`,
    [String(event.transactionId), event.connectorNumber, candidates.length]
  );

  for (const candidate of candidates) {
    await connection.query(
      `INSERT IGNORE INTO charging_session_link_candidates (transaction_id, trial_session_id) VALUES (?, ?)`,
      [String(event.transactionId), candidate.session_id]
    );
  }

  const sessionIds = candidates.map((c) => c.session_id);
  await connection.query(
    `UPDATE trial_sessions SET charge_link_status = 'ambiguous' WHERE session_id IN (${sessionIds
      .map(() => '?')
      .join(',')})`,
    sessionIds
  );

  logger.warn('Ambiguity detected: multiple candidates for the same connector (ref. OP-38)', {
    transactionId: event.transactionId,
    connectorNumber: event.connectorNumber,
    candidateCount: candidates.length,
  });
}

module.exports = { attemptCorrelation };
