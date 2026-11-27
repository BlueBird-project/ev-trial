// Sole store of email addresses for the whole module: EXCLUSIVELY in process memory
// (Map in RAM). No code path in this service writes an address to MySQL, files,
// logs, RabbitMQ, or MQTT topics. None of this survives a process restart (expected
// and documented behavior, see docs/ARCHITECTURE.md).
const logger = require('./logger');
const config = require('./config');

// trialSessionId -> { email, consent, registeredAt }
// Contacts captured in the survey/payment BEFORE the real OCPP transaction_id is known.
const pendingContacts = new Map();

// transactionId (string) -> { trialSessionId, email, sentWelcome, issueCodesSent: Set<string>, sentFinished, createdAt, lastActivityAt }
// Contacts already associated UNAMBIGUOUSLY with a real transaction.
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
  logger.info('Contact temporarily registered in RAM (pending transaction)', {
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

// Promotes a pending contact (keyed by survey) to an active session (keyed by transaction_id),
// once the existing conservative correlation has identified a SINGLE candidate survey
// ('suggested' or 'confirmed', never 'ambiguous'/'none'/'unmatched'). Idempotent.
function promoteToActive(transactionId, trialSessionId) {
  const txKey = String(transactionId);
  const existing = activeSessions.get(txKey);
  if (existing) return existing;

  const pending = popPendingContact(trialSessionId);
  if (!pending) return null; // no email registered for that survey: nothing to promote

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
  logger.info('Contact promoted to active session (unambiguous correlation)', {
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

// Mandatory requirement: once the final send has been handled, remove the address from memory.
function markFinishedAndClear(transactionId) {
  const txKey = String(transactionId);
  const existed = activeSessions.has(txKey);
  activeSessions.delete(txKey);
  if (existed) {
    logger.info('Session finished: contact removed from RAM', { transactionIdHash: shortHash(txKey) });
  }
  return existed;
}

// Cleanup of expired or abandoned pending contacts/sessions. Protection against memory
// leaks if a survey never gets a transaction, or if a session never receives 'stopped'.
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
    logger.info('RAM contact cleanup (expired/abandoned)', { removedPending, removedActive });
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
