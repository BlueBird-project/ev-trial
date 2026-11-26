// Esquema del contrato de publicación `user_events` (oficial, confirmado por Jorit).
// Campos documentados: v, id, ts, transaction_id, skip, group, identity, framing, flex, soc, capacity.
// NOTA IMPORTANTE: la obligatoriedad exacta de cada campo opcional (skip/group/identity/framing/soc/capacity)
// NO ha sido confirmada por Jorit en el texto recibido hasta ahora. Esta implementación asume, de forma
// explícita y provisional, que son opcionales (nullable) salvo v/id/ts/transaction_id/flex. Si Jorit confirma
// otra regla de obligatoriedad, solo hay que ajustar REQUIRED_FIELDS/OPTIONAL_FIELDS a continuación.
const REQUIRED_FIELDS = ['v', 'id', 'ts', 'transaction_id', 'flex'];
const OPTIONAL_FIELDS = ['skip', 'group', 'identity', 'framing', 'soc', 'capacity'];
const FLEX_VALUES = ['noflex', 'flex_12h', 'flex_24h'];
const SESSION_ID_REGEX = /^plb_cs_c([1-4])_session$/;

function validateUserEvent(payload) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { valid: false, reason: 'not_an_object' };
  }

  for (const field of REQUIRED_FIELDS) {
    if (payload[field] === undefined || payload[field] === null) {
      return { valid: false, reason: `missing_field:${field}` };
    }
  }

  for (const field of Object.keys(payload)) {
    if (!REQUIRED_FIELDS.includes(field) && !OPTIONAL_FIELDS.includes(field)) {
      return { valid: false, reason: `unexpected_field:${field}` };
    }
  }

  if (typeof payload.v !== 'number') return { valid: false, reason: 'invalid_v' };
  if (typeof payload.id !== 'string' || !SESSION_ID_REGEX.test(payload.id)) {
    return { valid: false, reason: 'invalid_id' };
  }
  if (typeof payload.ts !== 'string' || Number.isNaN(Date.parse(payload.ts))) {
    return { valid: false, reason: 'invalid_ts' };
  }
  if (typeof payload.transaction_id !== 'number' || !Number.isInteger(payload.transaction_id)) {
    // El contrato de suscripción (OCPP Manager) usa siempre enteros (ej. 4711); se exige lo mismo aquí
    // para mantener consistencia entre ambos lados del contrato.
    return { valid: false, reason: 'invalid_transaction_id' };
  }
  if (!FLEX_VALUES.includes(payload.flex)) {
    return { valid: false, reason: 'invalid_flex' };
  }
  if (payload.skip !== undefined && typeof payload.skip !== 'boolean') {
    return { valid: false, reason: 'invalid_skip' };
  }
  if (payload.group !== undefined && payload.group !== null && typeof payload.group !== 'string') {
    return { valid: false, reason: 'invalid_group' };
  }
  if (payload.identity !== undefined && payload.identity !== null && typeof payload.identity !== 'string') {
    return { valid: false, reason: 'invalid_identity' };
  }
  if (payload.framing !== undefined && payload.framing !== null && typeof payload.framing !== 'string') {
    return { valid: false, reason: 'invalid_framing' };
  }
  if (payload.soc !== undefined && payload.soc !== null && typeof payload.soc !== 'number') {
    return { valid: false, reason: 'invalid_soc' };
  }
  if (payload.capacity !== undefined && payload.capacity !== null && typeof payload.capacity !== 'number') {
    return { valid: false, reason: 'invalid_capacity' };
  }

  return { valid: true };
}

module.exports = { validateUserEvent, REQUIRED_FIELDS, OPTIONAL_FIELDS, FLEX_VALUES, SESSION_ID_REGEX };
