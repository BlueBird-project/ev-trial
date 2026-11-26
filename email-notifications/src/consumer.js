// Orquestador de notificaciones: decide qué correo enviar (si procede) para cada evento OCPP,
// manteniendo las direcciones de email EXCLUSIVAMENTE en contactStore (RAM). Nunca envía un correo
// a una transacción sin una correlación no-ambigua (ver correlationLookup.js).
//
// FASE 2 (petición Eduardo 25/11/2026): qué plantilla (si alguna) corresponde a cada evento ya NO
// está hardcodeado aquí. Se resuelve dinámicamente contra email_event_mappings (templateStore.js).
// Si no existe ninguna asociación ACTIVA para un evento, el evento se registra pero NO se envía
// ningún correo (comportamiento intencional: una instalación nueva de EWH no tiene mapeos activos).
const logger = require('./logger');
const contactStore = require('./contactStore');
const correlationLookup = require('./correlationLookup');
const templateStore = require('./templateStore');
const { renderTemplate } = require('./templateRenderer');
const outbox = require('./outbox');
const recentLog = require('./recentLog');
const { sendMail } = require('./mailer');

function buildVariables({ transactionId, connectorNumber, eventType, issueCode }) {
  return {
    connector_id: connectorNumber ? `C${connectorNumber}` : 'n/a',
    transaction_id: transactionId,
    event_code: issueCode ? `${eventType}:${issueCode}` : eventType,
    timestamp: new Date().toISOString(),
  };
}

// Busca la plantilla activa para el evento y, si existe, la envía. Devuelve true si hubo un
// INTENTO real de envío (éxito o fallo SMTP, ya reflejado en outbox/recentLog), o false si no
// había ninguna asociación activa (nada que enviar: comportamiento normal y esperado).
async function sendAndRecord({ transactionId, connectorNumber, notificationType, email, eventType, issueCode }) {
  const template = await templateStore.findActiveTemplateForEvent(eventType, issueCode);
  if (!template) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType,
      status: 'no_active_mapping',
      ramCleared: null,
      issueCode: issueCode || null,
    });
    return false;
  }

  const variables = buildVariables({ transactionId, connectorNumber, eventType, issueCode });
  const rendered = renderTemplate({ subject: template.subject, bodyHtml: template.body_html, bodyText: template.body_text, variables });

  try {
    await sendMail({ to: email, subject: rendered.subject, html: rendered.html, text: rendered.text });
    await outbox.recordOutcome(transactionId, notificationType, 'sent');
    recentLog.push({
      transactionId: String(transactionId),
      notificationType,
      status: 'sent',
      ramCleared: notificationType === 'session_stopped',
      issueCode: issueCode || null,
    });
    return true;
  } catch (err) {
    logger.error('Fallo al enviar notificación', { transactionId, notificationType, error: err.message });
    await outbox.recordOutcome(transactionId, notificationType, 'failed');
    recentLog.push({
      transactionId: String(transactionId),
      notificationType,
      status: 'failed',
      ramCleared: false,
      issueCode: issueCode || null,
    });
    return true; // hubo asociación/intento real (fallo de envío), distinto de "sin mapeo"
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Intenta resolver (y promover) la sesión activa para una transacción que aún no tiene contacto
// asociado en RAM, usando la correlación conservadora ya existente. Nunca adivina.
// Devuelve siempre { session, reason }: session es null si no se pudo resolver.
async function resolveSession(transactionId) {
  const existing = contactStore.getActiveSession(transactionId);
  if (existing) return { session: existing, reason: null };

  const trialSessionId = await correlationLookup.findTrialSessionForTransaction(transactionId);
  if (!trialSessionId) return { session: null, reason: 'skipped_no_link' };

  const promoted = contactStore.promoteToActive(transactionId, trialSessionId);
  if (!promoted) return { session: null, reason: 'skipped_no_email' };

  return { session: promoted, reason: null };
}

// mqtt-bridge reenvía el mismo evento a ocpp-consumer y a este servicio EN PARALELO (fanout, ver
// rabbitListener.js): no hay garantía de que ocpp-consumer ya haya calculado y confirmado la
// correlación (charging_session_links) en el instante en que este servicio procesa 'started'.
// Reintento acotado (no indefinido) para no perder el welcome por esa condición de carrera, sin
// bloquear el resto de mensajes de la cola más que unos pocos segundos como máximo.
const CORRELATION_RETRY_ATTEMPTS = 6;
const CORRELATION_RETRY_DELAY_MS = 400;

async function resolveSessionWithRetry(transactionId) {
  let last = await resolveSession(transactionId);
  for (let attempt = 0; attempt < CORRELATION_RETRY_ATTEMPTS && last.reason === 'skipped_no_link'; attempt += 1) {
    await delay(CORRELATION_RETRY_DELAY_MS);
    last = await resolveSession(transactionId);
  }
  return last;
}

async function handleStarted(event) {
  const { transactionId, connectorNumber } = event;
  const { session, reason } = await resolveSessionWithRetry(transactionId);

  if (!session) {
    await outbox.recordOutcome(transactionId, 'session_started', reason);
    recentLog.push({ transactionId: String(transactionId), notificationType: 'session_started', status: reason, ramCleared: null });
    return;
  }

  if (session.sentWelcome) {
    // Idempotente: ya enviado (retransmisión/duplicado). Se registra igualmente para que el
    // evento no "desaparezca" del monitor solo porque no generó un correo nuevo.
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_started',
      status: 'duplicate_ignored',
      ramCleared: null,
    });
    return;
  }

  const sent = await sendAndRecord({
    transactionId,
    connectorNumber,
    notificationType: 'session_started',
    email: session.email,
    eventType: 'started',
  });
  if (sent) contactStore.markWelcomeSent(transactionId);
}

async function handleIssue(event) {
  const { transactionId, connectorNumber, rawPayload } = event;
  const issueCode = rawPayload && rawPayload.issue;

  const session = contactStore.getActiveSession(transactionId);
  if (!session) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_issue',
      status: 'skipped_no_active_contact',
      ramCleared: null,
      issueCode: issueCode || null,
    });
    return; // sin contacto asociado: nada que notificar
  }

  if (session.issueCodesSent.has(issueCode)) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_issue',
      status: 'duplicate_ignored',
      ramCleared: null,
      issueCode: issueCode || null,
    });
    return; // evita duplicados por retransmisión del mismo evento (no bloquea OTROS códigos distintos)
  }

  const sent = await sendAndRecord({
    transactionId,
    connectorNumber,
    notificationType: 'session_issue',
    email: session.email,
    eventType: 'issue',
    issueCode,
  });
  if (sent) contactStore.markIssueSent(transactionId, issueCode);
}

async function handleStopped(event) {
  const { transactionId, connectorNumber } = event;
  const session = contactStore.getActiveSession(transactionId);
  if (!session) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_stopped',
      status: 'skipped_no_active_contact',
      ramCleared: null,
    });
    return; // sin contacto asociado: nada que notificar ni limpiar
  }

  if (session.sentFinished) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_stopped',
      status: 'duplicate_ignored',
      ramCleared: null,
    });
    return; // idempotente
  }

  await sendAndRecord({
    transactionId,
    connectorNumber,
    notificationType: 'session_stopped',
    email: session.email,
    eventType: 'stopped',
  });
  // Independientemente del resultado del envío (o de si había mapeo activo), la sesión se
  // considera gestionada: se elimina del RAM (requisito obligatorio).
  contactStore.markFinishedAndClear(transactionId);
}

async function handleEvent(event) {
  if (event.eventType === 'started') return handleStarted(event);
  if (event.eventType === 'issue') return handleIssue(event);
  if (event.eventType === 'stopped') return handleStopped(event);
}

// Llamado justo después de registrar un contacto nuevo (internalApi.js), para cubrir la condición
// de carrera en la que el evento 'started' real ya llegó ANTES de que el conductor introdujera su
// email. Sin esto, el welcome se perdería silenciosamente.
async function tryCatchUpAfterRegistration(trialSessionId) {
  const transactionId = await correlationLookup.findTransactionForTrialSession(trialSessionId);
  if (!transactionId) return; // todavía no hay transacción vinculada: se resolverá cuando llegue 'started'

  const session = contactStore.promoteToActive(transactionId, trialSessionId);
  if (!session || session.sentWelcome) return;

  const alreadyStarted = await correlationLookup.wasAlreadyStarted(transactionId);
  if (!alreadyStarted) return; // 'started' aún no ha llegado: el flujo normal del consumidor lo enviará

  const connectorNumber = await correlationLookup.getConnectorNumber(transactionId);
  const sent = await sendAndRecord({
    transactionId,
    connectorNumber,
    notificationType: 'session_started',
    email: session.email,
    eventType: 'started',
  });
  if (sent) contactStore.markWelcomeSent(transactionId);
}

// Reconciliación administrativa (PRIORIDAD 1): invocada DESPUÉS de que un operador confirma
// manualmente una correlación 'ambiguous'/'suggested' -> 'confirmed' desde Integration Monitor
// (nunca automática). Reevalúa si el Welcome pendiente puede enviarse ahora, sin duplicar y sin
// crear ninguna transacción OCPP nueva: solo reutiliza la correlación ya confirmada.
// Devuelve un status legible para la UI, nunca la dirección de email.
async function reconcileTransaction(transactionId) {
  const existing = contactStore.getActiveSession(transactionId);
  if (existing && existing.sentWelcome) return { status: 'already_sent' };

  const trialSessionId = await correlationLookup.findTrialSessionForTransaction(transactionId);
  if (!trialSessionId) return { status: 'still_no_link' };

  const session = existing || contactStore.promoteToActive(transactionId, trialSessionId);
  if (!session) return { status: 'no_pending_contact' };

  const alreadyStarted = await correlationLookup.wasAlreadyStarted(transactionId);
  if (!alreadyStarted) return { status: 'linked_awaiting_started' };

  if (session.sentWelcome) return { status: 'already_sent' };

  const connectorNumber = await correlationLookup.getConnectorNumber(transactionId);
  const sent = await sendAndRecord({
    transactionId,
    connectorNumber,
    notificationType: 'session_started',
    email: session.email,
    eventType: 'started',
  });
  if (sent) contactStore.markWelcomeSent(transactionId);
  return { status: sent ? 'welcome_sent' : 'no_active_mapping' };
}

module.exports = { handleEvent, tryCatchUpAfterRegistration, reconcileTransaction };
