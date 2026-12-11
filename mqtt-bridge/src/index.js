const config = require('./config');
const logger = require('./logger');
const { createMqttBridgeClient } = require('./mqttClient');
const { createStatusServer } = require('./statusServer');

// Password is only required when a username is configured (local dev broker can be anonymous).
if (config.username && !config.password) {
  logger.error(
    'MQTT password not found. Set MQTT_PASSWORD_FILE (recommended) or MQTT_PASSWORD before starting.'
  );
  process.exit(1);
}

logger.info('Starting mqtt-bridge (phase 1 - read-only)', {
  host: config.host,
  port: config.port,
  protocol: config.protocol,
  topic: config.topicSubscribe,
  qos: config.qos,
});

const client = createMqttBridgeClient();
const statusServer = createStatusServer(client);

function shutdown(signal) {
  logger.info('Shutting down mqtt-bridge', { signal });
  statusServer.close();
  client.end(false, {}, () => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejected promise', {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
});
