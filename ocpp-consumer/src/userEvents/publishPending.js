// Script MANUAL (no se ejecuta automáticamente al iniciar ocpp-consumer) para publicar los user_events
// pendientes del outbox hacia el broker MQTT LOCAL de pruebas. Nunca publica hacia el sandbox real.
const mqtt = require('mqtt');
const logger = require('../logger');
const { localMqttUrl, SANDBOX_HOST, allowPublish } = require('./publisherConfig');
const { topicForUserEvent } = require('./builder');
const { validateUserEvent } = require('./schema');
const { getDeliverableUserEvents, markDelivery } = require('./outbox');

function assertLocalOnly(url) {
  const host = new URL(url.replace('mqtt://', 'http://').replace('mqtts://', 'https://')).hostname;
  if (host === SANDBOX_HOST) {
    throw new Error(`Publicación rechazada: '${url}' apunta al sandbox real de EWH. Esto está prohibido en esta fase.`);
  }
  return host;
}

async function publishPendingUserEvents() {
  if (!allowPublish) {
    logger.error('Publicación de user_events deshabilitada (USER_EVENTS_ALLOW_PUBLISH != "true"). No se publica nada.');
    return;
  }

  const host = assertLocalOnly(localMqttUrl);
  const pending = await getDeliverableUserEvents();

  if (pending.length === 0) {
    logger.info('No hay user_events pendientes de publicar');
    return;
  }

  const client = mqtt.connect(localMqttUrl, { protocolVersion: 4 });

  await new Promise((resolve, reject) => {
    client.on('connect', resolve);
    client.on('error', reject);
  });

  logger.info('Conectado al broker LOCAL para publicar user_events (NUNCA el sandbox real)', { host });

  for (const row of pending) {
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const validation = validateUserEvent(payload);
    if (!validation.valid) {
      logger.error('Payload almacenado inválido; no se publica', { id: row.id, reason: validation.reason });
      await markDelivery(row.id, 'failed');
      continue;
    }

    const connectorNumber = payload.id.match(/c(\d)/)[1];
    const topic = topicForUserEvent(connectorNumber);

    await new Promise((resolve) => {
      client.publish(topic, JSON.stringify(payload), { qos: 1 }, async (err) => {
        if (err) {
          logger.error('Fallo al publicar user_event local', { id: row.id, error: err.message });
          await markDelivery(row.id, 'failed');
        } else {
          logger.info('user_event publicado en broker LOCAL', { id: row.id, topic, transactionId: row.transaction_id });
          await markDelivery(row.id, 'published_local');
        }
        resolve();
      });
    });
  }

  client.end();
}

if (require.main === module) {
  publishPendingUserEvents()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('Error ejecutando la publicación manual de user_events', { error: err.message });
      process.exit(1);
    });
}

module.exports = { publishPendingUserEvents, assertLocalOnly };
