require('dotenv').config();

// Host of the LOCAL broker (test Mosquitto) to which demo events are allowed to be published.
// Must NEVER point to the real EWH sandbox: protected by an explicit safeguard in publisher.js.
const SANDBOX_HOST = 'sndbx.ewhindelang.de';

module.exports = {
  localMqttUrl: process.env.DEMO_MQTT_URL || 'mqtt://mosquitto-local:1883',
  SANDBOX_HOST,
  demoControlsEnabled: process.env.DEMO_CONTROLS_ENABLED === 'true',
};
