require('dotenv').config();

// Host of the LOCAL broker (test Mosquitto) to which user_events are allowed to be published at this stage.
// Must NEVER point to the real EWH sandbox: protected by an explicit safeguard in publisher.js.
const SANDBOX_HOST = 'sndbx.ewhindelang.de';

module.exports = {
  localMqttUrl: process.env.USER_EVENTS_MQTT_URL || 'mqtt://mosquitto-local:1883',
  SANDBOX_HOST,
  allowPublish: process.env.USER_EVENTS_ALLOW_PUBLISH === 'true',
};
