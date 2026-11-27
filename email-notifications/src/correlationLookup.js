// Reuses EXCLUSIVELY the existing conservative correlation (ocpp-consumer/src/correlation.js):
// this module never invents or guesses associations, it only reads the already-computed result.
// 'suggested' implies candidate_count = 1 (unambiguous); 'ambiguous'/'none'/'unmatched' are
// deliberately excluded so as not to link an email to the wrong transaction.
const pool = require('./db');

async function findTrialSessionForTransaction(transactionId) {
  const [rows] = await pool.query(
    `SELECT trial_session_id FROM charging_session_links
     WHERE transaction_id = ? AND link_status IN ('suggested', 'confirmed') AND trial_session_id IS NOT NULL`,
    [String(transactionId)]
  );
  return rows.length > 0 ? rows[0].trial_session_id : null;
}

async function findTransactionForTrialSession(trialSessionId) {
  const [rows] = await pool.query(
    `SELECT transaction_id FROM charging_session_links
     WHERE trial_session_id = ? AND link_status IN ('suggested', 'confirmed')
     ORDER BY matched_at DESC LIMIT 1`,
    [trialSessionId]
  );
  return rows.length > 0 ? rows[0].transaction_id : null;
}

// To resolve the race condition "email registered AFTER the real started event".
async function wasAlreadyStarted(transactionId) {
  const [rows] = await pool.query(
    `SELECT start_time FROM charging_sessions WHERE transaction_id = ? AND start_time IS NOT NULL`,
    [String(transactionId)]
  );
  return rows.length > 0;
}

// Used in the "catch-up" path (see consumer.js): the original OCPP event is no longer available
// at that point, so the connector number is retrieved from the already-persisted aggregated state.
async function getConnectorNumber(transactionId) {
  const [rows] = await pool.query('SELECT connector_number FROM charging_sessions WHERE transaction_id = ?', [
    String(transactionId),
  ]);
  return rows.length > 0 ? rows[0].connector_number : null;
}

module.exports = {
  findTrialSessionForTransaction,
  findTransactionForTrialSession,
  wasAlreadyStarted,
  getConnectorNumber,
};
