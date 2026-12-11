const pool = require('../db');

// Guarantees: a single payload per transaction (never overwritten with a different one = "contradictory").
async function enqueueUserEvent({ transactionId, connectorSessionId, payload }) {
  const payloadJson = JSON.stringify(payload);
  const [rows] = await pool.query('SELECT payload, status FROM user_events_outbox WHERE transaction_id = ?', [
    String(transactionId),
  ]);

  if (rows.length === 0) {
    await pool.query(
      `INSERT INTO user_events_outbox (transaction_id, connector_session_id, payload, status) VALUES (?, ?, ?, 'pending')`,
      [String(transactionId), connectorSessionId, payloadJson]
    );
    return { status: 'enqueued' };
  }

  const existingPayload = typeof rows[0].payload === 'string' ? rows[0].payload : JSON.stringify(rows[0].payload);
  if (existingPayload === payloadJson) {
    return { status: 'duplicate_same_payload', currentStatus: rows[0].status };
  }

  return { status: 'contradictory', currentStatus: rows[0].status };
}

async function getDeliverableUserEvents() {
  const [rows] = await pool.query(
    "SELECT id, transaction_id, connector_session_id, payload FROM user_events_outbox WHERE status IN ('pending','failed')"
  );
  return rows;
}

async function markDelivery(id, status) {
  // published_at records a successful delivery only; failed attempts keep their previous value.
  await pool.query(
    "UPDATE user_events_outbox SET status = ?, published_at = IF(? LIKE 'published%', NOW(), published_at) WHERE id = ?",
    [status, status, id]
  );
}

module.exports = { enqueueUserEvent, getDeliverableUserEvents, markDelivery };
