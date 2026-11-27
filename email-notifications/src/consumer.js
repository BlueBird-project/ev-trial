// Notification orchestrator: decides which email to send (if any) for each OCPP event,
// keeping email addresses EXCLUSIVELY in contactStore (RAM). Never sends an email
// for a transaction without an unambiguous correlation (see correlationLookup.js).
//
// PHASE 2 (Eduardo's request 2026-11-25): which template (if any) corresponds to each event is NO
// longer hardcoded here. It is resolved dynamically against email_event_mappings (templateStore.js).
// If there is no ACTIVE mapping for an event, the event is logged but NO email is sent
// (intentional behavior: a fresh EWH installation has no active mappings).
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

// Looks up the active template for the event and, if one exists, sends it. Returns true if there
// was a real send ATTEMPT (success or SMTP failure, already reflected in outbox/recentLog), or
// false if there was no active mapping (nothing to send: normal, expected behavior).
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
    logger.error('Failed to send notification', { transactionId, notificationType, error: err.message });
    await outbox.recordOutcome(transactionId, notificationType, 'failed');
    recentLog.push({
      transactionId: String(transactionId),
      notificationType,
      status: 'failed',
      ramCleared: false,
      issueCode: issueCode || null,
    });
    return true; // there was a real mapping/attempt (send failure), distinct from "no mapping"
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Attempts to resolve (and promote) the active session for a transaction that doesn't yet have a
// contact associated in RAM, using the existing conservative correlation. Never guesses.
// Always returns { session, reason }: session is null if it could not be resolved.
async function resolveSession(transactionId) {
  const existing = contactStore.getActiveSession(transactionId);
  if (existing) return { session: existing, reason: null };

  const trialSessionId = await correlationLookup.findTrialSessionForTransaction(transactionId);
  if (!trialSessionId) return { session: null, reason: 'skipped_no_link' };

  const promoted = contactStore.promoteToActive(transactionId, trialSessionId);
  if (!promoted) return { session: null, reason: 'skipped_no_email' };

  return { session: promoted, reason: null };
}

// mqtt-bridge forwards the same event to ocpp-consumer and to this service IN PARALLEL (fanout, see
// rabbitListener.js): there is no guarantee that ocpp-consumer has already computed and confirmed
// the correlation (charging_session_links) at the moment this service processes 'started'.
// Bounded retry (not indefinite) so the welcome email isn't lost to that race condition, without
// blocking the rest of the queue messages for more than a few seconds at most.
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
    // Idempotent: already sent (retransmission/duplicate). It is still logged so the
    // event doesn't "disappear" from the monitor just because it didn't generate a new email.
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
    return; // no contact associated: nothing to notify
  }

  if (session.issueCodesSent.has(issueCode)) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_issue',
      status: 'duplicate_ignored',
      ramCleared: null,
      issueCode: issueCode || null,
    });
    return; // avoids duplicates from retransmission of the same event (does not block OTHER distinct codes)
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
    return; // no contact associated: nothing to notify or clear
  }

  if (session.sentFinished) {
    recentLog.push({
      transactionId: String(transactionId),
      notificationType: 'session_stopped',
      status: 'duplicate_ignored',
      ramCleared: null,
    });
    return; // idempotent
  }

  await sendAndRecord({
    transactionId,
    connectorNumber,
    notificationType: 'session_stopped',
    email: session.email,
    eventType: 'stopped',
  });
  // Regardless of the send outcome (or whether there was an active mapping), the session is
  // considered handled: it is removed from RAM (mandatory requirement).
  contactStore.markFinishedAndClear(transactionId);
}

async function handleEvent(event) {
  if (event.eventType === 'started') return handleStarted(event);
  if (event.eventType === 'issue') return handleIssue(event);
  if (event.eventType === 'stopped') return handleStopped(event);
}

// Called right after registering a new contact (internalApi.js), to cover the race condition
// where the real 'started' event already arrived BEFORE the driver entered their
// email. Without this, the welcome email would be silently lost.
async function tryCatchUpAfterRegistration(trialSessionId) {
  const transactionId = await correlationLookup.findTransactionForTrialSession(trialSessionId);
  if (!transactionId) return; // no transaction linked yet: will be resolved when 'started' arrives

  const session = contactStore.promoteToActive(transactionId, trialSessionId);
  if (!session || session.sentWelcome) return;

  const alreadyStarted = await correlationLookup.wasAlreadyStarted(transactionId);
  if (!alreadyStarted) return; // 'started' hasn't arrived yet: the normal consumer flow will send it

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

// Administrative reconciliation (PRIORITY 1): invoked AFTER an operator manually confirms
// an 'ambiguous'/'suggested' -> 'confirmed' correlation from Integration Monitor
// (never automatic). Re-evaluates whether the pending Welcome email can now be sent, without
// duplicating and without creating any new OCPP transaction: it only reuses the already-confirmed
// correlation. Returns a UI-readable status, never the email address.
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
