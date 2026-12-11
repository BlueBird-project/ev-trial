// Idempotent persistence of OCPP events (started/stopped/issue).
// Guarantees:
//  - Every received event is kept in ocpp_events_log (auditable, append-only history).
//  - charging_sessions holds the aggregated state per transaction_id (UNIQUE), without duplicating rows.
//  - Reordered or repeated events never overwrite a more recent state (guarded by last_event_ts).
//  - 'issue' is NEVER assumed to be the end of a session: it is only recorded, without touching 'status'.
const { attemptCorrelation } = require('./correlation');

function statusForEventType(eventType) {
  if (eventType === 'started') return 'active';
  if (eventType === 'stopped') return 'completed';
  return null; // 'issue': no final state is inferred
}

// An event is only considered "out of order" if it is STRICTLY older than the last one applied.
// With second-resolution timestamps, started/stopped can share the same ts: that is not a duplicate,
// they are distinct events (exact dedup by id+event+transaction_id+ts already happens earlier, in mqtt-bridge).
function isNotOlderThan(existingTs, incomingTs) {
  if (!existingTs) return true;
  return new Date(incomingTs).getTime() >= new Date(existingTs).getTime();
}

// Returns { created, updated, ignoredOutOfOrder } and never throws on duplicates: they are a normal part of the QoS1 flow.
async function persistEvent(pool, event) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    await connection.query(
      `INSERT INTO ocpp_events_log
        (session_ocpp_id, site, connector_number, event_type, transaction_id, event_ts, schema_version, raw_payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        event.sessionOcppId,
        event.site || 'plb',
        event.connectorNumber,
        event.eventType,
        String(event.transactionId),
        new Date(event.timestamp),
        event.schemaVersion,
        JSON.stringify(event.rawPayload),
      ]
    );

    const [rows] = await connection.query(
      'SELECT last_event_ts FROM charging_sessions WHERE transaction_id = ? FOR UPDATE',
      [String(event.transactionId)]
    );

    let result;

    if (rows.length === 0) {
      const status = statusForEventType(event.eventType) || 'pending';
      // demo_marker is a NON-contractual field, added only by the Integration Monitor's demo
      // publisher; it allows demo data to be unambiguously identified and cleaned up without touching real data.
      const isDemo = Boolean(event.rawPayload && event.rawPayload.demo_marker);
      await connection.query(
        `INSERT INTO charging_sessions
          (transaction_id, charge_point_id, site, connector_number, start_time, end_time, status,
           last_event_type, last_event_ts, raw_messages, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(event.transactionId),
          event.sessionOcppId,
          event.site || 'plb',
          event.connectorNumber,
          event.eventType === 'started' ? new Date(event.timestamp) : null,
          event.eventType === 'stopped' ? new Date(event.timestamp) : null,
          status,
          event.eventType,
          new Date(event.timestamp),
          JSON.stringify(event.rawPayload),
          isDemo,
        ]
      );
      result = { created: true, updated: false, ignoredOutOfOrder: false };
    } else if (!isNotOlderThan(rows[0].last_event_ts, event.timestamp)) {
      // Event strictly older than the last one already applied: ignored to avoid regressing the state.
      result = { created: false, updated: false, ignoredOutOfOrder: true };
    } else {
      const updates = ['last_event_type = ?', 'last_event_ts = ?', 'raw_messages = ?'];
      const params = [event.eventType, new Date(event.timestamp), JSON.stringify(event.rawPayload)];

      if (event.eventType === 'started') {
        updates.push('start_time = ?', "status = 'active'");
        params.push(new Date(event.timestamp));
      } else if (event.eventType === 'stopped') {
        updates.push('end_time = ?', "status = 'completed'");
        params.push(new Date(event.timestamp));
      }
      // 'issue': only last_event_type/last_event_ts/raw_messages are updated; 'status' remains untouched.

      params.push(String(event.transactionId));
      await connection.query(`UPDATE charging_sessions SET ${updates.join(', ')} WHERE transaction_id = ?`, params);
      result = { created: false, updated: true, ignoredOutOfOrder: false };
    }

    await attemptCorrelation(connection, event);

    await connection.commit();
    return result;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = { persistEvent };
