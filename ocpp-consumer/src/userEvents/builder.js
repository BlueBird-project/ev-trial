// Constructor puro del payload `user_events`. No realiza I/O (ni MQTT ni MySQL): facilita las pruebas unitarias.
const { validateUserEvent } = require('./schema');

// CORRECCIÓN DE AUDITORÍA (2026-11-19): `ts` ya NO tiene un valor por defecto ("ahora"). El contrato de
// Jorit exige que `ts` sea el momento REAL de envío de la encuesta (trial_sessions.survey_submitted_at),
// nunca el instante en que se construye el paquete MQTT (que puede ocurrir minutos/horas después, tras
// la correlación con el evento OCPP). Omitir `ts` es ahora un error explícito, no un valor adivinado.
function buildUserEventPayload({ transactionId, connectorNumber, skip, group, identity, framing, flex, soc, capacity, ts }) {
  if (!ts) {
    throw new Error(
      "buildUserEventPayload requiere 'ts' explícito (momento real de envío de la encuesta); no se admite un valor por defecto"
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
    throw new Error(`Payload de user_event inválido (${result.reason})`);
  }

  return payload;
}

function topicForUserEvent(connectorNumber) {
  return `bluebird/plb/user_events/ui/plb_cs_c${connectorNumber}_ui_event`;
}

module.exports = { buildUserEventPayload, topicForUserEvent };
