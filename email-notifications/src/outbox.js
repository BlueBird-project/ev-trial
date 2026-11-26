// Outbox de notificaciones: reutiliza la tabla ya existente driver_notifications_outbox
// (migraciones 001/003). Almacena ÚNICAMENTE metadatos no personales: transaction_id, tipo de
// notificación y estado. Nunca la dirección de email ni el contenido del mensaje.
const pool = require('./db');

async function getStatus(transactionId, notificationType) {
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

module.exports = { getStatus, recordOutcome };
