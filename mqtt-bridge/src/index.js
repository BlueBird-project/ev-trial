const config = require('./config');
const logger = require('./logger');
const { createMqttBridgeClient } = require('./mqttClient');
const { createStatusServer } = require('./statusServer');

// Solo se exige contraseña cuando hay usuario configurado (broker local de desarrollo puede ser anónimo).
if (config.username && !config.password) {
  logger.error(
    'No se encontró la contraseña MQTT. Defina MQTT_PASSWORD_FILE (recomendado) o MQTT_PASSWORD antes de iniciar.'
  );
  process.exit(1);
}

logger.info('Iniciando mqtt-bridge (fase 1 - solo lectura)', {
  host: config.host,
  port: config.port,
  protocol: config.protocol,
  topic: config.topicSubscribe,
  qos: config.qos,
});

const client = createMqttBridgeClient();
const statusServer = createStatusServer();

function shutdown(signal) {
  logger.info('Apagando mqtt-bridge', { signal });
  statusServer.close();
  client.end(false, {}, () => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Promesa rechazada sin manejar', {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});

process.on('uncaughtException', (err) => {
  logger.error('Excepción no capturada', { error: err.message });
});
