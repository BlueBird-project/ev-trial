// MANUAL script (never runs automatically when ocpp-consumer starts) to publish pending
// user_events from the outbox to the LOCAL test MQTT broker. Never publishes to the real sandbox.
const mqtt = require('mqtt');
const logger = require('../logger');
const { localMqttUrl, SANDBOX_HOST, allowPublish } = require('./publisherConfig');
const { topicForUserEvent } = require('./builder');
const { validateUserEvent, SESSION_ID_REGEX } = require('./schema');
const { getDeliverableUserEvents, markDelivery } = require('./outbox');

function assertLocalOnly(url) {
  const host = new URL(url.replace('mqtt://', 'http://').replace('mqtts://', 'https://')).hostname;
  if (host === SANDBOX_HOST) {
    throw new Error(`Publication rejected: '${url}' points to the real EWH sandbox. This is forbidden at this stage.`);
  }
  return host;
}

async function publishPendingUserEvents() {
  if (!allowPublish) {
    logger.error('user_events publication disabled (USER_EVENTS_ALLOW_PUBLISH != "true"). Nothing will be published.');
    return;
  }

  const host = assertLocalOnly(localMqttUrl);
  const pending = await getDeliverableUserEvents();

  if (pending.length === 0) {
    logger.info('No user_events pending publication');
    return;
  }

  const client = mqtt.connect(localMqttUrl, { protocolVersion: 4 });

  await new Promise((resolve, reject) => {
    client.on('connect', resolve);
    client.on('error', reject);
  });

  logger.info('Connected to the LOCAL broker to publish user_events (NEVER the real sandbox)', { host });

  for (const row of pending) {
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const validation = validateUserEvent(payload);
    if (!validation.valid) {
      logger.error('Stored payload invalid; not publishing', { id: row.id, reason: validation.reason });
      await markDelivery(row.id, 'failed');
      continue;
    }

    const [, site, connectorNumber] = payload.id.match(SESSION_ID_REGEX);
    const topic = topicForUserEvent(site, Number(connectorNumber));

    await new Promise((resolve) => {
      client.publish(topic, JSON.stringify(payload), { qos: 1 }, async (err) => {
        if (err) {
          logger.error('Failed to publish local user_event', { id: row.id, error: err.message });
          await markDelivery(row.id, 'failed');
        } else {
          logger.info('user_event published on LOCAL broker', { id: row.id, topic, transactionId: row.transaction_id });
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
      logger.error('Error running manual user_events publication', { error: err.message });
      process.exit(1);
    });
}

module.exports = { publishPendingUserEvents, assertLocalOnly };
