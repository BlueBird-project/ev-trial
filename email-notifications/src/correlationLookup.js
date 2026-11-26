// Reutiliza EXCLUSIVAMENTE la correlación conservadora ya existente (ocpp-consumer/src/correlation.js):
// este módulo nunca inventa ni adivina asociaciones, solo lee el resultado ya calculado.
// 'suggested' implica candidate_count = 1 (no ambiguo); 'ambiguous'/'none'/'unmatched' quedan
// deliberadamente excluidos para no vincular un email a la transacción equivocada.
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

// Para resolver la condición de carrera "email registrado DESPUÉS del evento started real".
async function wasAlreadyStarted(transactionId) {
  const [rows] = await pool.query(
    `SELECT start_time FROM charging_sessions WHERE transaction_id = ? AND start_time IS NOT NULL`,
    [String(transactionId)]
  );
  return rows.length > 0;
}

// Usado en el camino de "catch-up" (ver consumer.js): el evento OCPP original ya no está disponible
// en ese momento, así que el número de conector se recupera del estado agregado ya persistido.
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
