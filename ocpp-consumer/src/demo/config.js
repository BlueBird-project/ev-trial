require('dotenv').config();

// Host del broker LOCAL (Mosquitto de pruebas) al que se permite publicar eventos de demo.
// NUNCA debe apuntar al sandbox real de EWH: se protege con una salvaguarda explícita en publisher.js.
const SANDBOX_HOST = 'sndbx.ewhindelang.de';

module.exports = {
  localMqttUrl: process.env.DEMO_MQTT_URL || 'mqtt://mosquitto-local:1883',
  SANDBOX_HOST,
  demoControlsEnabled: process.env.DEMO_CONTROLS_ENABLED === 'true',
};
