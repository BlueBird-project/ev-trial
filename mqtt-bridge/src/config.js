const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Reads the password from a secret file (preferred) or a local environment variable (dev only).
function readSecret(envValue, fileEnvValue) {
  if (fileEnvValue) {
    const resolved = path.resolve(fileEnvValue);
    if (!fs.existsSync(resolved)) {
      return undefined;
    }
    const content = fs.readFileSync(resolved, 'utf8').trim();
    return content.length > 0 ? content : undefined;
  }
  if (envValue && envValue.trim().length > 0) {
    return envValue.trim();
  }
  return undefined;
}

const SANDBOX_HOST = 'sndbx.ewhindelang.de';
// Hosts allowed for local development mode without TLS (our own Mosquitto broker).
const ALLOWED_INSECURE_HOSTS = ['mosquitto-local', 'localhost', '127.0.0.1'];

function buildRabbitMqUrl() {
  const user = process.env.RABBITMQ_USER;
  const password = readSecret(process.env.RABBITMQ_PASSWORD, process.env.RABBITMQ_PASSWORD_FILE);
  if (user && password) {
    const host = process.env.RABBITMQ_HOST || 'rabbitmq';
    const port = process.env.RABBITMQ_PORT || '5672';
    return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}`;
  }
  return process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';
}

const config = {
  host: process.env.MQTT_HOST || SANDBOX_HOST,
  port: Number(process.env.MQTT_PORT || 8883),
  protocol: process.env.MQTT_PROTOCOL || 'mqtts',
  protocolVersion: Number(process.env.MQTT_PROTOCOL_VERSION || 4), // 4 = MQTT 3.1.1
  username: process.env.MQTT_USERNAME !== undefined ? process.env.MQTT_USERNAME : 'ui',
  password: readSecret(process.env.MQTT_PASSWORD, process.env.MQTT_PASSWORD_FILE),
  // Comma-separated list allowed (e.g. one topic per configured site) in case the broker ACL for `ui`
  // does not permit the `+` site wildcard.
  topicSubscribe: (process.env.MQTT_TOPIC_SUBSCRIBE || 'bluebird/+/charging_sessions/ocpp_manager/+')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean),
  // Single-connection design (Jorit, 2026-12-11): user_events are published on THIS connection, as `ui`.
  userEventsPublishEnabled: process.env.USER_EVENTS_REAL_PUBLISH_ENABLED === 'true',
  internalServiceToken: readSecret(process.env.INTERNAL_SERVICE_TOKEN, process.env.INTERNAL_SERVICE_TOKEN_FILE),
  qos: Number(process.env.MQTT_QOS || 1),
  clientIdPrefix: process.env.MQTT_CLIENT_ID_PREFIX || 'bluebird-mqtt-bridge',
  minTlsVersion: process.env.MQTT_MIN_TLS_VERSION || 'TLSv1.2',
  healthFile: process.env.MQTT_HEALTH_FILE || '/tmp/mqtt-bridge-healthy',
  initialReconnectMs: Number(process.env.MQTT_INITIAL_RECONNECT_MS || 1000),
  maxReconnectMs: Number(process.env.MQTT_MAX_RECONNECT_MS || 30000),
  allowInsecureLocal: process.env.MQTT_ALLOW_INSECURE_LOCAL === 'true',
  // Internal RabbitMQ (our own infrastructure, NOT the EWH broker): forwarding of validated events.
  rabbitMqUrl: buildRabbitMqUrl(),
  ocppEventsQueue: process.env.OCPP_EVENTS_QUEUE || 'ocpp_manager_events',
  // Fanout: the same event must reach both ocpp-consumer (persistence) AND email-notifications
  // (notifications), without the two competing for messages from a single queue.
  ocppEventsExchange: process.env.OCPP_EVENTS_EXCHANGE || 'ocpp_manager_events_fanout',
  ocppNotificationsQueue: process.env.OCPP_NOTIFICATIONS_QUEUE || 'ocpp_manager_events_notifications',
};

// Safeguard: never allow a connection without TLS against the real sandbox host,
// and require the explicit MQTT_ALLOW_INSECURE_LOCAL=true flag for any non-TLS connection.
if (config.protocol !== 'mqtts') {
  if (config.host === SANDBOX_HOST) {
    throw new Error(`Insecure configuration rejected: protocol '${config.protocol}' is not allowed against ${SANDBOX_HOST}`);
  }
  if (!config.allowInsecureLocal || !ALLOWED_INSECURE_HOSTS.includes(config.host)) {
    throw new Error(
      `Insecure configuration rejected: protocol '${config.protocol}' is only allowed for local development ` +
      `(allowed hosts: ${ALLOWED_INSECURE_HOSTS.join(', ')}) with MQTT_ALLOW_INSECURE_LOCAL=true`
    );
  }
}

module.exports = config;
