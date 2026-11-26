// Fase 3 — correlación CONSERVADORA entre encuestas (trial_sessions) y transacciones OCPP.
//
// Principio rector (explícito, no negociable): el contrato actual de EWH no incluye ningún
// identificador compartido entre la encuesta y la transacción real del cargador. Por tanto,
// coincidir por charger_number + estar "a la espera" NO es prueba suficiente de correspondencia.
// Esta función NUNCA marca una asociación como 'confirmed' automáticamente: como mucho propone
// ('suggested') un único candidato para revisión humana, o dejar constancia de 'ambiguous'/'unmatched'.
// La resolución definitiva de cómo correlacionar de forma inequívoca es la decisión pendiente OP-38.
//
// Nota (26/11/2026, Charger Management): esta consulta busca candidatos ÚNICAMENTE por
// `charger_number` (= connector_number global), sin conocer de qué cargador físico vino la
// encuesta. Por eso `backend/src/chargerRoutes.ts` (assertNoActiveConnectorCollision) impide crear
// o activar dos cargadores distintos con el mismo connector_number: si eso ocurriera, esta función
// mezclaría sin saberlo encuestas de cargadores distintos. Ver docs/PENDING_DECISIONS.md punto 12.
const logger = require('./logger');

async function attemptCorrelation(connection, event) {
  if (event.eventType !== 'started') return; // solo tiene sentido evaluar candidatos al iniciar la transacción
  if (event.connectorNumber == null) return; // sin conector identificado no hay nada que correlacionar

  const [existingLink] = await connection.query(
    'SELECT id FROM charging_session_links WHERE transaction_id = ?',
    [String(event.transactionId)]
  );
  if (existingLink.length > 0) return; // ya evaluada (idempotente): no se reevalúa en reintentos/duplicados

  const [candidates] = await connection.query(
    `SELECT session_id FROM trial_sessions
     WHERE charger_number = ? AND charge_link_status = 'awaiting_charge_start'
     ORDER BY payment_confirmed_at ASC`,
    [event.connectorNumber]
  );

  if (candidates.length === 0) {
    logger.info('Transacción sin encuesta candidata (no se inventa correspondencia)', {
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
    logger.info('Candidato único sugerido (pendiente de confirmación manual)', {
      transactionId: event.transactionId,
      connectorNumber: event.connectorNumber,
    });
    return;
  }

  // Más de un candidato simultáneo para el mismo conector: ambigüedad real. No se adivina cuál es;
  // se registran TODOS los candidatos para revisión manual, sin trial_session_id definitivo.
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

  logger.warn('Ambigüedad detectada: varios candidatos para el mismo conector (ref. OP-38)', {
    transactionId: event.transactionId,
    connectorNumber: event.connectorNumber,
    candidateCount: candidates.length,
  });
}

module.exports = { attemptCorrelation };
