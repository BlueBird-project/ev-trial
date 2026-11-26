const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Lee la contraseña desde un archivo de secreto (preferido) o desde variable de entorno local (solo dev).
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
// Hosts permitidos para el modo de desarrollo local sin TLS (broker Mosquitto propio).
const ALLOWED_INSECURE_HOSTS = ['mosquitto-local', 'localhost', '127.0.0.1'];

const config = {
  host: process.env.MQTT_HOST || SANDBOX_HOST,
  port: Number(process.env.MQTT_PORT || 8883),
  protocol: process.env.MQTT_PROTOCOL || 'mqtts',
  protocolVersion: Number(process.env.MQTT_PROTOCOL_VERSION || 4), // 4 = MQTT 3.1.1
  username: process.env.MQTT_USERNAME !== undefined ? process.env.MQTT_USERNAME : 'ui',
  password: readSecret(process.env.MQTT_PASSWORD, process.env.MQTT_PASSWORD_FILE),
  topicSubscribe: process.env.MQTT_TOPIC_SUBSCRIBE || 'bluebird/plb/charging_sessions/ocpp_manager/+',
  qos: Number(process.env.MQTT_QOS || 1),
  clientIdPrefix: process.env.MQTT_CLIENT_ID_PREFIX || 'bluebird-mqtt-bridge',
  minTlsVersion: process.env.MQTT_MIN_TLS_VERSION || 'TLSv1.2',
  healthFile: process.env.MQTT_HEALTH_FILE || '/tmp/mqtt-bridge-healthy',
  initialReconnectMs: Number(process.env.MQTT_INITIAL_RECONNECT_MS || 1000),
  maxReconnectMs: Number(process.env.MQTT_MAX_RECONNECT_MS || 30000),
  allowInsecureLocal: process.env.MQTT_ALLOW_INSECURE_LOCAL === 'true',
  // RabbitMQ interno (infraestructura propia, NO es el broker de EWH): reenvío de eventos validados.
  rabbitMqUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672',
  ocppEventsQueue: process.env.OCPP_EVENTS_QUEUE || 'ocpp_manager_events',
  // Fanout: el mismo evento debe llegar a ocpp-consumer (persistencia) Y a email-notifications
  // (notificaciones), sin que ambos compitan por los mensajes de una única cola.
  ocppEventsExchange: process.env.OCPP_EVENTS_EXCHANGE || 'ocpp_manager_events_fanout',
  ocppNotificationsQueue: process.env.OCPP_NOTIFICATIONS_QUEUE || 'ocpp_manager_events_notifications',
};

// Salvaguarda: jamás permitir una conexión sin TLS contra el host real del sandbox,
// y exigir el flag explícito MQTT_ALLOW_INSECURE_LOCAL=true para cualquier conexión sin TLS.
if (config.protocol !== 'mqtts') {
  if (config.host === SANDBOX_HOST) {
    throw new Error(`Configuración insegura rechazada: protocolo '${config.protocol}' no permitido contra ${SANDBOX_HOST}`);
  }
  if (!config.allowInsecureLocal || !ALLOWED_INSECURE_HOSTS.includes(config.host)) {
    throw new Error(
      `Configuración insegura rechazada: protocolo '${config.protocol}' solo permitido para desarrollo local ` +
      `(hosts permitidos: ${ALLOWED_INSECURE_HOSTS.join(', ')}) con MQTT_ALLOW_INSECURE_LOCAL=true`
    );
  }
}

module.exports = config;
