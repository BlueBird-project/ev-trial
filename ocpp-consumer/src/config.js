require('dotenv').config();
const fs = require('fs');

// Reads a secret from a file (preferred, e.g. a Docker secret) or an environment variable
// (development only). Same convention used across the other services.
function readSecret(envValue, fileEnvValue) {
  if (fileEnvValue) {
    try {
      const content = fs.readFileSync(fileEnvValue, 'utf8').trim();
      if (content.length > 0) return content;
    } catch {
      // fall through
    }
  }
  return envValue && envValue.trim().length > 0 ? envValue.trim() : undefined;
}

function buildRabbitMqUrl() {
  const user = process.env.RABBITMQ_USER;
  const password = readSecret(process.env.RABBITMQ_PASSWORD, process.env.RABBITMQ_PASSWORD_FILE);
  if (user && password) {
    const host = process.env.RABBITMQ_HOST || 'rabbitmq';
    const port = process.env.RABBITMQ_PORT || '5672';
    return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}`;
  }
  return process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
}

module.exports = {
  rabbitMqUrl: buildRabbitMqUrl(),
  ocppEventsQueue: process.env.OCPP_EVENTS_QUEUE || 'ocpp_manager_events',
  db: {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: readSecret(process.env.DB_PASSWORD, process.env.DB_PASSWORD_FILE) || 'root',
    database: process.env.DB_NAME || 'ev_trial_demo',
  },
  healthFile: process.env.OCPP_CONSUMER_HEALTH_FILE || '/tmp/ocpp-consumer-healthy',
  initialReconnectMs: Number(process.env.OCPP_CONSUMER_INITIAL_RECONNECT_MS || 1000),
  maxReconnectMs: Number(process.env.OCPP_CONSUMER_MAX_RECONNECT_MS || 30000),
  adminPort: Number(process.env.ADMIN_PORT || 8082),
  mqttBridgeStatusUrl: process.env.MQTT_BRIDGE_STATUS_URL || 'http://mqtt-bridge:8081/status',
};
