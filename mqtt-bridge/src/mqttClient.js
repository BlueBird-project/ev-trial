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
    // No crítico: el healthcheck de Docker simplemente fallará si no puede escribirse.
  }
}

function markUnhealthy() {
  try {
    if (fs.existsSync(config.healthFile)) fs.unlinkSync(config.healthFile);
  } catch (err) {
    // No crítico.
  }
}

function connectorFromTopic(topic) {
  const parts = topic.split('/');
  return parts[parts.length - 1];
}

// Deduplicación en memoria: evita procesar dos veces el mismo evento (id+event+transaction_id+ts).
// Tamaño acotado para no crecer sin límite en una ejecución prolongada.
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
  // Estable entre reinicios (no aleatorio): necesario si en el futuro se activa sesión persistente (clean:false).
  const clientId = config.clientIdPrefix;
  let currentReconnectDelay = config.initialReconnectMs;
  const isSecure = config.protocol === 'mqtts';

  const connectOptions = {
    host: config.host,
    port: config.port,
    protocol: config.protocol, // 'mqtts' => TLS obligatorio; 'mqtt' solo permitido en desarrollo local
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
    connectOptions.rejectUnauthorized = true; // mantiene la validación de certificados TLS activa
    connectOptions.minVersion = config.minTlsVersion; // exige TLS 1.2 o superior
  }

  const client = mqtt.connect(connectOptions);

  client.on('connect', () => {
    currentReconnectDelay = config.initialReconnectMs;
    client.options.reconnectPeriod = currentReconnectDelay;
    state.setConnected(true);
    logger.info('Conexión establecida con el broker MQTT', { host: config.host, port: config.port, secure: isSecure });

    client.subscribe(config.topicSubscribe, { qos: config.qos }, (err) => {
      if (err) {
        state.setSubscribed(false);
        state.recordError(err.message);
        logger.error('Fallo al suscribirse al topic', { topic: config.topicSubscribe, error: err.message });
        return;
      }
      state.setSubscribed(true);
      logger.info('Suscripción correcta', { topic: config.topicSubscribe, qos: config.qos });
      markHealthy();
    });
  });

  client.on('reconnect', () => {
    logger.warn('Reintentando conexión con el broker MQTT', { delayMs: currentReconnectDelay });
  });

  client.on('close', () => {
    markUnhealthy();
    state.setConnected(false);
    state.setSubscribed(false);
    currentReconnectDelay = Math.min(currentReconnectDelay * 2, config.maxReconnectMs);
    client.options.reconnectPeriod = currentReconnectDelay;
    logger.warn('Conexión cerrada con el broker MQTT', { nextDelayMs: currentReconnectDelay });
  });

  client.on('offline', () => {
    markUnhealthy();
    state.setConnected(false);
    logger.warn('Cliente MQTT fuera de línea');
  });

  client.on('error', (err) => {
    // mqtt.js gestiona el reintento internamente; solo registramos el error.
    state.recordError(err.message);
    logger.error('Error en el cliente MQTT', { error: err.message });
  });

  client.on('message', (topic, payloadBuffer) => {
    const connectorFallback = connectorFromTopic(topic);
    const result = validatePayload(payloadBuffer.toString('utf8'));

    if (!result.valid) {
      logger.warn('Mensaje descartado: payload inválido', {
        topic,
        connectorId: connectorFallback,
        reason: result.reason,
      });
      return;
    }

    const dedupeKey = `${result.sessionId}|${result.eventType}|${result.transactionId}|${result.timestamp}`;
    if (isDuplicate(dedupeKey)) {
      logger.warn('Evento duplicado descartado', {
        topic,
        connectorNumber: result.connectorNumber,
        eventType: result.eventType,
        transactionId: result.transactionId,
      });
      return;
    }

    logger.info('Evento OCPP recibido', {
      topic,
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

    // Reenvío a la cola interna (RabbitMQ propio, no EWH) para persistencia/correlación aguas abajo.
    forwardOcppEvent({
      schemaVersion: result.schemaVersion,
      sessionOcppId: result.sessionId,
      connectorNumber: result.connectorNumber,
      eventType: result.eventType,
      transactionId: result.transactionId,
      timestamp: result.timestamp,
      rawPayload: result.raw,
    }).then((forwarded) => {
      if (!forwarded) {
        logger.error('Evento OCPP validado pero NO reenviado a la cola interna (ver error anterior)', {
          transactionId: result.transactionId,
          eventType: result.eventType,
        });
      }
    });
  });

  return client;
}

module.exports = { createMqttBridgeClient };
