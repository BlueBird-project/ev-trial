// AUTOMATIC publisher of `user_events` to EWH's REAL broker (Phase 1, Jorit 2026-12-09 meeting).
//
// Rules this file enforces:
//  - NEVER publishes a user_event whose underlying association is not 'confirmed' (enqueueUserEvent
//    is only ever called from admin/confirmLink.js, i.e. after an explicit manual confirmation —
//    this module only drains what is already in the outbox, it never decides what goes in).
//  - Disabled by default (USER_EVENTS_REAL_PUBLISH_ENABLED must be explicitly 'true'): opening a
//    connection to the real EWH broker, even just to publish, must be an explicit, approved step.
//  - Safe retries: anything that fails to publish is marked 'failed' and is retried on the next
//    sweep (getDeliverableUserEvents already selects both 'pending' and 'failed' rows) — it is
//    never dropped silently.
//  - Duplicate-handling: a transaction can only ever have ONE outbox row (UNIQUE KEY on
//    transaction_id, enforced by enqueueUserEvent in outbox.js); re-publishing the same row after a
//    reconnect is idempotent at EWH's side because the payload is byte-for-byte identical (QoS 1,
//    not QoS 2, so at-least-once delivery is accepted here deliberately).
const mqtt = require('mqtt');
const logger = require('../logger');
const config = require('./publisherConfig');
const { topicForUserEvent } = require('./builder');
const { validateUserEvent, SESSION_ID_REGEX } = require('./schema');
const { getDeliverableUserEvents, markDelivery } = require('./outbox');

let client = null;
let connected = false;
let reconnectDelay = config.realPublishInitialReconnectMs;
let sweepTimer = null;
let sweeping = false;

function siteAndConnectorFromId(id) {
  const match = typeof id === 'string' ? id.match(SESSION_ID_REGEX) : null;
  if (!match) return null;
  return { site: match[1], connectorNumber: Number(match[2]) };
}

function connect() {
  if (client) return;
  logger.info('Connecting to the REAL EWH broker to publish user_events', {
    host: config.realBroker.host,
    port: config.realBroker.port,
  });

  client = mqtt.connect({
    host: config.realBroker.host,
    port: config.realBroker.port,
    protocol: 'mqtts',
    protocolVersion: config.realBroker.protocolVersion,
    username: config.realBroker.username,
    password: config.realBroker.password,
    clientId: 'bluebird-ocpp-consumer-user-events',
    clean: true,
    keepalive: 60,
    connectTimeout: 15000,
    rejectUnauthorized: true,
    minVersion: config.realBroker.minTlsVersion,
    reconnectPeriod: 0, // manual backoff below, consistent with mqtt-bridge's pattern
  });

  client.on('connect', () => {
    connected = true;
    reconnectDelay = config.realPublishInitialReconnectMs;
    logger.info('Connected to the REAL EWH broker for user_events publication');
    sweepOutbox();
  });

  client.on('error', (err) => {
    logger.error('Error in the real user_events MQTT client', { error: err.message });
  });

  client.on('close', () => {
    if (connected) logger.warn('Connection to the real EWH broker (user_events) closed; retrying', { delayMs: reconnectDelay });
    connected = false;
    client = null;
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.realPublishMaxReconnectMs);
  });
}

function publishOne(row) {
  return new Promise((resolve) => {
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const validation = validateUserEvent(payload);
    if (!validation.valid) {
      logger.error('Stored payload invalid; not publishing to the real broker', { id: row.id, reason: validation.reason });
      markDelivery(row.id, 'failed').finally(resolve);
      return;
    }

    const identity = siteAndConnectorFromId(payload.id);
    if (!identity) {
      logger.error('Could not derive site/connector from payload id; not publishing', { id: row.id, payloadId: payload.id });
      markDelivery(row.id, 'failed').finally(resolve);
      return;
    }

    const topic = topicForUserEvent(identity.site, identity.connectorNumber);
    client.publish(topic, JSON.stringify(payload), { qos: 1 }, async (err) => {
      if (err) {
        logger.error('Failed to publish user_event to the real EWH broker; will retry on next sweep', {
          id: row.id,
          transactionId: row.transaction_id,
          error: err.message,
        });
        await markDelivery(row.id, 'failed');
      } else {
        logger.info('user_event published to the REAL EWH broker', {
          id: row.id,
          topic,
          transactionId: row.transaction_id,
        });
        await markDelivery(row.id, 'published_sandbox');
      }
      resolve();
    });
  });
}

async function sweepOutbox() {
  if (!config.realPublishEnabled || !connected || sweeping) return;
  sweeping = true;
  try {
    const pending = await getDeliverableUserEvents();
    for (const row of pending) {
      await publishOne(row);
    }
  } catch (err) {
    logger.error('Error sweeping the user_events outbox for real publication', { error: err.message });
  } finally {
    sweeping = false;
  }
}

// Called right after a link is confirmed and its user_event enqueued (admin/confirmLink.js), so
// eligible events are released as soon as possible instead of waiting for the next periodic sweep.
// Never throws: if publishing is disabled or the broker is unreachable, the event just stays
// 'pending' and the periodic sweep (or the next confirmation) will pick it up later.
async function triggerPublishAfterConfirm() {
  if (!config.realPublishEnabled) return;
  try {
    await sweepOutbox();
  } catch (err) {
    logger.error('Error triggering immediate user_events publication after confirmation', { error: err.message });
  }
}

// Starts the background connection + periodic sweep. Safe to call unconditionally at service
// startup: it is a no-op unless USER_EVENTS_REAL_PUBLISH_ENABLED=true.
function startRealPublisher() {
  if (!config.realPublishEnabled) {
    logger.info('Automatic real user_events publication is disabled (USER_EVENTS_REAL_PUBLISH_ENABLED != "true")');
    return;
  }
  connect();
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = setInterval(sweepOutbox, config.realPublishIntervalMs);
}

module.exports = { startRealPublisher, triggerPublishAfterConfirm };
