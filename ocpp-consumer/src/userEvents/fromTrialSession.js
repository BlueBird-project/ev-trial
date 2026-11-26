// Mapeo de la elección de flexibilidad del conductor al vocabulario exacto del contrato user_events.
const DURATION_TO_FLEX = { nein: 'noflex', '12h': 'flex_12h', '24h': 'flex_24h' };

const pool = require('../db');
const { buildUserEventPayload } = require('./builder');

// Construye el payload de user_events a partir de una trial_session ya vinculada (CONFIRMADA).
// CORRECCIÓN DE AUDITORÍA: `ts` debe ser el momento REAL de envío de la encuesta (survey_submitted_at,
// fijado por el servidor en /decision o /direct-payment), NUNCA el instante en que se construye este paquete.
async function buildUserEventFromTrialSession({ transactionId, connectorNumber, trialSessionId }) {
  const [rows] = await pool.query(
    `SELECT survey_submitted_at, experimental_group, identity_type, message_shown, duration_range, soc, battery_capacity
     FROM trial_sessions WHERE session_id = ?`,
    [trialSessionId]
  );

  if (rows.length === 0) {
    throw new Error(`trial_session no encontrada: ${trialSessionId}`);
  }

  const row = rows[0];
  if (!row.survey_submitted_at) {
    throw new Error(
      `trial_session ${trialSessionId} no tiene survey_submitted_at registrado; no se puede construir un ts fiable`
    );
  }

  const isSkip = row.experimental_group === 'skipped';
  const flex = DURATION_TO_FLEX[row.duration_range] || 'noflex';

  return buildUserEventPayload({
    transactionId: Number(transactionId),
    connectorNumber,
    skip: isSkip,
    group: isSkip ? null : row.experimental_group,
    identity: isSkip ? null : row.identity_type,
    framing: isSkip ? null : row.message_shown,
    flex,
    soc: row.soc !== null && row.soc !== undefined ? Number(row.soc) : null,
    capacity: row.battery_capacity !== null && row.battery_capacity !== undefined ? Number(row.battery_capacity) : null,
    ts: new Date(row.survey_submitted_at).toISOString(),
  });
}

module.exports = { buildUserEventFromTrialSession, DURATION_TO_FLEX };
