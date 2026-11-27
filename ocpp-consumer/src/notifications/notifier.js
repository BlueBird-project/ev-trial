// Driver notification orchestrator. Design principles:
//  - Only notifies when a CONFIRMED survey<->transaction link exists (never over 'suggested'/'ambiguous').
//  - The email lives in driver_contacts, separate from the OCPP events (ocpp_events_log/charging_sessions).
//  - Deduplicated by (transaction_id, notification_type) via UNIQUE in driver_notifications_outbox.
//  - Email is optional: if there is no contact, it is recorded as 'skipped_no_email' without error.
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
    logger.info('Notification already sent previously; skipping (avoids duplicates)', { transactionId, notificationType });
    return { status: 'already_sent' };
  }

  const trialSessionId = await findConfirmedTrialSession(transactionId);
  if (!trialSessionId) {
    logger.info('No CONFIRMED link with survey; not notifying (avoids notifying the wrong person)', {
      transactionId,
      notificationType,
    });
    await recordOutcome(transactionId, notificationType, 'skipped_no_link');
    return { status: 'skipped_no_link' };
  }

  const email = await getContactEmail(trialSessionId);
  if (!email) {
    logger.info('Survey has no contact email (optional field); not notifying', { transactionId, notificationType });
    await recordOutcome(transactionId, notificationType, 'skipped_no_email');
    return { status: 'skipped_no_email' };
  }

  const { subject, text } = buildNotification(notificationType);

  try {
    await sendMail({ to: email, subject, text });
    await recordOutcome(transactionId, notificationType, 'sent');
    return { status: 'sent' };
  } catch (err) {
    logger.error('Failed to send notification', { transactionId, notificationType, error: err.message });
    await recordOutcome(transactionId, notificationType, 'failed');
    return { status: 'failed' };
  }
}

module.exports = { notifyDriver };
