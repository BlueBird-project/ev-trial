require('dotenv').config();
const fs = require('fs');
const path = require('path');

// Host of the LOCAL broker (test Mosquitto) to which user_events are allowed to be published at this stage.
// Must NEVER point to the real EWH sandbox: protected by an explicit safeguard in publisher.js.
const SANDBOX_HOST = 'sndbx.ewhindelang.de';

function readSecret(envValue, fileEnvValue) {
  if (fileEnvValue) {
    const resolved = path.resolve(fileEnvValue);
    if (!fs.existsSync(resolved)) return undefined;
    const content = fs.readFileSync(resolved, 'utf8').trim();
    return content.length > 0 ? content : undefined;
  }
  if (envValue && envValue.trim().length > 0) return envValue.trim();
  return undefined;
}

module.exports = {
  localMqttUrl: process.env.USER_EVENTS_MQTT_URL || 'mqtt://mosquitto-local:1883',
  SANDBOX_HOST,
  allowPublish: process.env.USER_EVENTS_ALLOW_PUBLISH === 'true',

  // --- Real EWH broker (Phase 1, Jorit 2026-12-09): automatic outgoing user_events publication. ---
  // Disabled by default: requires an explicit opt-in (USER_EVENTS_REAL_PUBLISH_ENABLED=true) before
  // this process ever opens a connection to EWH's real broker, per "do not publish test messages to
  // EWH's real broker without explicit approval".
  realPublishEnabled: process.env.USER_EVENTS_REAL_PUBLISH_ENABLED === 'true',
  realBroker: {
    host: process.env.USER_EVENTS_MQTT_HOST || SANDBOX_HOST,
    port: Number(process.env.USER_EVENTS_MQTT_PORT || 8883),
    protocolVersion: 4,
    username: process.env.USER_EVENTS_MQTT_USERNAME || 'ui',
    password: readSecret(process.env.USER_EVENTS_MQTT_PASSWORD, process.env.USER_EVENTS_MQTT_PASSWORD_FILE),
    minTlsVersion: process.env.USER_EVENTS_MQTT_MIN_TLS_VERSION || 'TLSv1.2',
  },
  realPublishIntervalMs: Number(process.env.USER_EVENTS_REAL_PUBLISH_INTERVAL_MS || 10000),
  realPublishInitialReconnectMs: Number(process.env.USER_EVENTS_REAL_RECONNECT_MS || 1000),
  realPublishMaxReconnectMs: Number(process.env.USER_EVENTS_REAL_MAX_RECONNECT_MS || 30000),
};
