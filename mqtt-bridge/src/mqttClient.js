const fs = require('fs');
const mqtt = require('mqtt');
const config = require('./config');
const logger = require('./logger');
const { validatePayload } = require('./validator');
const { forwardOcppEvent } = require('./rabbitmq');
const state = require('./state');

function markHealthy() {
  try {
    fs.writeFileSync(config.healthFile, String(Date.now()));
  } catch (err) {
    // Not critical: Docker's healthcheck will simply fail if this can't be written.
  }
}

function markUnhealthy() {
  try {
    if (fs.existsSync(config.healthFile)) fs.unlinkSync(config.healthFile);
  } catch (err) {
    // Not critical.
  }
}

function connectorFromTopic(topic) {
  const parts = topic.split('/');
  return parts[parts.length - 1];
}

// In-memory deduplication: avoids processing the same event twice (id+event+transaction_id+ts).
// Size is bounded so it doesn't grow without limit during a long-running execution.
const MAX_SEEN_KEYS = 500;
const seenEventKeys = new Map();

function isDuplicate(key) {
  if (seenEventKeys.has(key)) return true;
  seenEventKeys.set(key, Date.now());
  if (seenEventKeys.size > MAX_SEEN_KEYS) {
    const oldestKey = seenEventKeys.keys().next().value;
    seenEventKeys.delete(oldestKey);
  }
  return false;
}

function createMqttBridgeClient() {
  // Stable across restarts (not random): needed if persistent sessions (clean:false) are enabled in the future.
  const clientId = config.clientIdPrefix;
  let currentReconnectDelay = config.initialReconnectMs;
  const isSecure = config.protocol === 'mqtts';

  const connectOptions = {
    host: config.host,
    port: config.port,
    protocol: config.protocol, // 'mqtts' => TLS mandatory; 'mqtt' only allowed in local development
    protocolVersion: config.protocolVersion, // 4 = MQTT 3.1.1
    clientId,
    clean: true,
    keepalive: 60,
    connectTimeout: 15000,
    reconnectPeriod: currentReconnectDelay,
  };

  if (config.username) {
    connectOptions.username = config.username;
    connectOptions.password = config.password;
  }

  if (isSecure) {
    connectOptions.rejectUnauthorized = true; // keeps TLS certificate validation enabled
    connectOptions.minVersion = config.minTlsVersion; // requires TLS 1.2 or higher
  }

  const client = mqtt.connect(connectOptions);

  client.on('connect', () => {
    currentReconnectDelay = config.initialReconnectMs;
    client.options.reconnectPeriod = currentReconnectDelay;
    state.setConnected(true);
    logger.info('Connection established with the MQTT broker', { host: config.host, port: config.port, secure: isSecure });

    client.subscribe(config.topicSubscribe, { qos: config.qos }, (err) => {
      if (err) {
        state.setSubscribed(false);
        state.recordError(err.message);
        logger.error('Failed to subscribe to topic', { topic: config.topicSubscribe, error: err.message });
        return;
      }
      state.setSubscribed(true);
      logger.info('Subscription successful', { topic: config.topicSubscribe, qos: config.qos });
      markHealthy();
    });
  });

  client.on('reconnect', () => {
    logger.warn('Retrying connection to the MQTT broker', { delayMs: currentReconnectDelay });
  });

  client.on('close', () => {
    markUnhealthy();
    state.setConnected(false);
    state.setSubscribed(false);
    currentReconnectDelay = Math.min(currentReconnectDelay * 2, config.maxReconnectMs);
    client.options.reconnectPeriod = currentReconnectDelay;
    logger.warn('Connection closed with the MQTT broker', { nextDelayMs: currentReconnectDelay });
  });

  client.on('offline', () => {
    markUnhealthy();
    state.setConnected(false);
    logger.warn('MQTT client offline');
  });

  client.on('error', (err) => {
    // mqtt.js handles retrying internally; we only log the error.
    state.recordError(err.message);
    logger.error('Error in the MQTT client', { error: err.message });
  });

  client.on('message', (topic, payloadBuffer) => {
    const connectorFallback = connectorFromTopic(topic);
    const result = validatePayload(payloadBuffer.toString('utf8'));

    if (!result.valid) {
      logger.warn('Message discarded: invalid payload', {
        topic,
        connectorId: connectorFallback,
        reason: result.reason,
      });
      return;
    }

    const dedupeKey = `${result.sessionId}|${result.eventType}|${result.transactionId}|${result.timestamp}`;
    if (isDuplicate(dedupeKey)) {
      logger.warn('Duplicate event discarded', {
        topic,
        connectorNumber: result.connectorNumber,
        eventType: result.eventType,
        transactionId: result.transactionId,
      });
      return;
    }

    logger.info('OCPP event received', {
      topic,
      site: result.site,
      connectorNumber: result.connectorNumber,
      sessionId: result.sessionId,
      eventType: result.eventType,
      transactionId: result.transactionId,
      timestamp: result.timestamp,
    });

    state.recordEvent({
      eventType: result.eventType,
      connectorNumber: result.connectorNumber,
      transactionId: result.transactionId,
    });

    // Forward to the internal queue (our own RabbitMQ, not EWH) for downstream persistence/correlation.
    forwardOcppEvent({
      schemaVersion: result.schemaVersion,
      sessionOcppId: result.sessionId,
      site: result.site,
      connectorNumber: result.connectorNumber,
      eventType: result.eventType,
      transactionId: result.transactionId,
      timestamp: result.timestamp,
      rawPayload: result.raw,
    }).then((forwarded) => {
      if (!forwarded) {
        logger.error('OCPP event validated but NOT forwarded to the internal queue (see previous error)', {
          transactionId: result.transactionId,
          eventType: result.eventType,
        });
      }
    });
  });

  return client;
}

module.exports = { createMqttBridgeClient };
