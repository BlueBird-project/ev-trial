// Shared MQTT connection state, updated by mqttClient.js and exposed read-only
// by statusServer.js. Contains no secrets (the password is never stored here).
const config = require('./config');

// mode: 'sandbox' if pointing to the real EWH host, 'local' in any other case (mosquitto-local, etc.)
const SANDBOX_HOST = 'sndbx.ewhindelang.de';

const state = {
  connected: false,
  secure: config.protocol === 'mqtts',
  subscribed: false,
  host: config.host,
  port: config.port,
  topicSubscribe: config.topicSubscribe,
  mode: config.host === SANDBOX_HOST ? 'sandbox' : 'local',
  lastEventAt: null,
  lastEventType: null,
  lastEventConnector: null,
  lastEventTransactionId: null,
  lastErrorAt: null,
  lastErrorMessage: null,
};

function setConnected(connected) {
  state.connected = connected;
}

function setSubscribed(subscribed) {
  state.subscribed = subscribed;
}

function recordEvent({ eventType, connectorNumber, transactionId }) {
  state.lastEventAt = new Date().toISOString();
  state.lastEventType = eventType;
  state.lastEventConnector = connectorNumber;
  state.lastEventTransactionId = transactionId;
}

function recordError(message) {
  state.lastErrorAt = new Date().toISOString();
  state.lastErrorMessage = message;
}

function getState() {
  return { ...state };
}

module.exports = { setConnected, setSubscribed, recordEvent, recordError, getState };
