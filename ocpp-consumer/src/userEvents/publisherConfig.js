require('dotenv').config();

// Host del broker LOCAL (Mosquitto de pruebas) al que se permite publicar user_events en esta fase.
// NUNCA debe apuntar al sandbox real de EWH: se protege con una salvaguarda explícita en publisher.js.
const SANDBOX_HOST = 'sndbx.ewhindelang.de';

module.exports = {
  localMqttUrl: process.env.USER_EVENTS_MQTT_URL || 'mqtt://mosquitto-local:1883',
  SANDBOX_HOST,
  allowPublish: process.env.USER_EVENTS_ALLOW_PUBLISH === 'true',
};
