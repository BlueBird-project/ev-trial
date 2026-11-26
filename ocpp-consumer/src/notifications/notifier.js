// Orquestador de notificaciones al conductor. Principios de diseño:
//  - Solo notifica cuando existe un vínculo encuesta<->transacción CONFIRMADO (nunca sobre 'suggested'/'ambiguous').
//  - El email vive en driver_contacts, separado de los eventos OCPP (ocpp_events_log/charging_sessions).
//  - Deduplicado por (transaction_id, notification_type) vía UNIQUE en driver_notifications_outbox.
//  - Email es opcional: si no hay contacto, se registra como 'skipped_no_email' sin error.
const pool = require('../db');
const logger = require('../logger');
const { sendMail } = require('./mailer');
const { buildNotification } = require('./templates');

async function findConfirmedTrialSession(transactionId) {
  const [rows] = await pool.query(
    `SELECT trial_session_id FROM charging_session_links WHERE transaction_id = ? AND link_status = 'confirmed'`,
    [String(transactionId)]
  );
  return rows.length > 0 ? rows[0].trial_session_id : null;
}

async function getContactEmail(trialSessionId) {
  const [rows] = await pool.query('SELECT email FROM driver_contacts WHERE trial_session_id = ?', [trialSessionId]);
  return rows.length > 0 ? rows[0].email : null;
}

async function alreadyHandled(transactionId, notificationType) {
  const [rows] = await pool.query(
    'SELECT status FROM driver_notifications_outbox WHERE transaction_id = ? AND notification_type = ?',
    [String(transactionId), notificationType]
  );
  return rows.length > 0 ? rows[0].status : null;
}

async function recordOutcome(transactionId, notificationType, status) {
  await pool.query(
    `INSERT INTO driver_notifications_outbox (transaction_id, notification_type, status, sent_at)
     VALUES (?, ?, ?, IF(? = 'sent', NOW(), NULL))
     ON DUPLICATE KEY UPDATE status = VALUES(status), sent_at = VALUES(sent_at)`,
    [String(transactionId), notificationType, status, status]
  );
}

async function notifyDriver({ transactionId, notificationType }) {
  const existingStatus = await alreadyHandled(transactionId, notificationType);
  if (existingStatus === 'sent') {
    logger.info('Notificación ya enviada anteriormente; se omite (evita duplicados)', { transactionId, notificationType });
    return { status: 'already_sent' };
  }

  const trialSessionId = await findConfirmedTrialSession(transactionId);
  if (!trialSessionId) {
    logger.info('Sin vínculo CONFIRMADO con encuesta; no se notifica (evita notificar a la persona equivocada)', {
      transactionId,
      notificationType,
    });
    await recordOutcome(transactionId, notificationType, 'skipped_no_link');
    return { status: 'skipped_no_link' };
  }

  const email = await getContactEmail(trialSessionId);
  if (!email) {
    logger.info('Encuesta sin email de contacto (campo opcional); no se notifica', { transactionId, notificationType });
    await recordOutcome(transactionId, notificationType, 'skipped_no_email');
    return { status: 'skipped_no_email' };
  }

  const { subject, text } = buildNotification(notificationType);

  try {
    await sendMail({ to: email, subject, text });
    await recordOutcome(transactionId, notificationType, 'sent');
    return { status: 'sent' };
  } catch (err) {
    logger.error('Fallo al enviar notificación', { transactionId, notificationType, error: err.message });
    await recordOutcome(transactionId, notificationType, 'failed');
    return { status: 'failed' };
  }
}

module.exports = { notifyDriver };
