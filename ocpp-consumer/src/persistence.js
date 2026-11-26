// Persistencia idempotente de eventos OCPP (started/stopped/issue).
// Garantías:
//  - Todo evento recibido queda en ocpp_events_log (historial auditable, append-only).
//  - charging_sessions mantiene el estado agregado por transaction_id (UNIQUE), sin duplicar filas.
//  - Eventos reordenados o repetidos no sobrescriben un estado más reciente (guardia por last_event_ts).
//  - 'issue' NUNCA se asume como fin de sesión: solo se registra, sin tocar 'status'.
const { attemptCorrelation } = require('./correlation');

function statusForEventType(eventType) {
  if (eventType === 'started') return 'active';
  if (eventType === 'stopped') return 'completed';
  return null; // 'issue': no se infiere un estado final
}

// Solo se considera "fuera de orden" un evento ESTRICTAMENTE más antiguo que el último aplicado.
// Con timestamps de resolución de segundo, started/stopped pueden compartir el mismo ts: no es un duplicado,
// son eventos distintos (la deduplicación exacta por id+event+transaction_id+ts ya ocurre antes, en mqtt-bridge).
function isNotOlderThan(existingTs, incomingTs) {
  if (!existingTs) return true;
  return new Date(incomingTs).getTime() >= new Date(existingTs).getTime();
}

// Devuelve { created, updated, ignoredOutOfOrder } y nunca lanza por duplicados: son parte normal del flujo QoS1.
async function persistEvent(pool, event) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    await connection.query(
      `INSERT INTO ocpp_events_log
        (session_ocpp_id, connector_number, event_type, transaction_id, event_ts, schema_version, raw_payload)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        event.sessionOcppId,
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
      // demo_marker es un campo NO contractual, añadido solo por el publicador de demo del Integration
      // Monitor; permite distinguir e inequívocamente limpiar datos de demostración sin tocar datos reales.
      const isDemo = Boolean(event.rawPayload && event.rawPayload.demo_marker);
      await connection.query(
        `INSERT INTO charging_sessions
          (transaction_id, charge_point_id, connector_number, start_time, end_time, status,
           last_event_type, last_event_ts, raw_messages, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(event.transactionId),
          event.sessionOcppId,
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
      // Evento estrictamente más antiguo que el último ya aplicado: se ignora para no regresionar el estado.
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
      // 'issue': solo se actualizan last_event_type/last_event_ts/raw_messages; 'status' queda intacto.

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
