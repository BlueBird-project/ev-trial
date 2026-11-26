// Único almacén de direcciones de email de todo el módulo: EXCLUSIVAMENTE en memoria del proceso
// (Map en RAM). Ninguna ruta de código de este servicio escribe una dirección en MySQL, archivos,
// logs, RabbitMQ ni topics MQTT. Nada de esto sobrevive a un reinicio del proceso (comportamiento
// esperado y documentado, ver docs/ARCHITECTURE.md).
const logger = require('./logger');
const config = require('./config');

// trialSessionId -> { email, consent, registeredAt }
// Contactos capturados en la encuesta/pago ANTES de conocer el transaction_id OCPP real.
const pendingContacts = new Map();

// transactionId (string) -> { trialSessionId, email, sentWelcome, issueCodesSent: Set<string>, sentFinished, createdAt, lastActivityAt }
// Contactos ya asociados de forma NO ambigua a una transacción real.
const activeSessions = new Map();

function shortHash(value) {
  let hash = 0;
  const str = String(value);
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

function registerContact(trialSessionId, email, consent) {
  if (!trialSessionId || !email || consent !== true) return false;
  pendingContacts.set(trialSessionId, { email, consent, registeredAt: Date.now() });
  logger.info('Contacto registrado temporalmente en RAM (pendiente de transacción)', {
    trialSessionIdHash: shortHash(trialSessionId),
  });
  return true;
}

function hasPendingContact(trialSessionId) {
  return pendingContacts.has(trialSessionId);
}

function popPendingContact(trialSessionId) {
  const entry = pendingContacts.get(trialSessionId);
  if (!entry) return null;
  pendingContacts.delete(trialSessionId);
  return entry;
}

function getActiveSession(transactionId) {
  return activeSessions.get(String(transactionId)) || null;
}

// Promueve un contacto pendiente (keyed por encuesta) a sesión activa (keyed por transaction_id),
// una vez que la correlación conservadora ya existente identificó una ÚNICA encuesta candidata
// ('suggested' o 'confirmed', nunca 'ambiguous'/'none'/'unmatched'). Idempotente.
function promoteToActive(transactionId, trialSessionId) {
  const txKey = String(transactionId);
  const existing = activeSessions.get(txKey);
  if (existing) return existing;

  const pending = popPendingContact(trialSessionId);
  if (!pending) return null; // sin email registrado para esa encuesta: nada que promover

  const session = {
    trialSessionId,
    email: pending.email,
    sentWelcome: false,
    issueCodesSent: new Set(),
    sentFinished: false,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
  };
  activeSessions.set(txKey, session);
  logger.info('Contacto promovido a sesión activa (correlación no ambigua)', {
    transactionIdHash: shortHash(txKey),
  });
  return session;
}

function markWelcomeSent(transactionId) {
  const s = activeSessions.get(String(transactionId));
  if (s) {
    s.sentWelcome = true;
    s.lastActivityAt = Date.now();
  }
}

function markIssueSent(transactionId, code) {
  const s = activeSessions.get(String(transactionId));
  if (s) {
    s.issueCodesSent.add(code);
    s.lastActivityAt = Date.now();
  }
}

// Requisito obligatorio: una vez gestionado el envío final, eliminar la dirección de memoria.
function markFinishedAndClear(transactionId) {
  const txKey = String(transactionId);
  const existed = activeSessions.has(txKey);
  activeSessions.delete(txKey);
  if (existed) {
    logger.info('Sesión finalizada: contacto eliminado de RAM', { transactionIdHash: shortHash(txKey) });
  }
  return existed;
}

// Limpieza de contactos pendientes/sesiones caducadas o abandonadas. Protección ante fugas de
// memoria si una encuesta nunca llega a tener transacción, o si una sesión nunca recibe 'stopped'.
function cleanupExpired() {
  const now = Date.now();
  const pendingTtlMs = config.pendingContactTtlMinutes * 60 * 1000;
  const activeTtlMs = config.activeSessionTtlMinutes * 60 * 1000;
  let removedPending = 0;
  let removedActive = 0;

  for (const [key, value] of pendingContacts.entries()) {
    if (now - value.registeredAt > pendingTtlMs) {
      pendingContacts.delete(key);
      removedPending += 1;
    }
  }
  for (const [key, value] of activeSessions.entries()) {
    if (now - value.lastActivityAt > activeTtlMs) {
      activeSessions.delete(key);
      removedActive += 1;
    }
  }
  if (removedPending || removedActive) {
    logger.info('Limpieza de contactos en RAM (caducados/abandonados)', { removedPending, removedActive });
  }
  return { removedPending, removedActive };
}

function getCounts() {
  return { pendingContacts: pendingContacts.size, activeSessions: activeSessions.size };
}

module.exports = {
  registerContact,
  hasPendingContact,
  popPendingContact,
  getActiveSession,
  promoteToActive,
  markWelcomeSent,
  markIssueSent,
  markFinishedAndClear,
  cleanupExpired,
  getCounts,
};
