// Estado compartido de la conexión MQTT, actualizado por mqttClient.js y expuesto solo-lectura
// por statusServer.js. No contiene secretos (nunca se guarda la contraseña aquí).
const config = require('./config');

// mode: 'sandbox' si apunta al host real de EWH, 'local' en cualquier otro caso (mosquitto-local, etc.)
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
