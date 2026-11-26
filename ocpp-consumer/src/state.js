// Estado compartido del consumidor RabbitMQ, expuesto solo-lectura vía el servidor HTTP interno.
const state = {
  rabbitMqConnected: false,
  consuming: false,
  lastMessageAt: null,
  lastMessageTransactionId: null,
  lastErrorAt: null,
  lastErrorMessage: null,
};

function setRabbitConnected(connected) {
  state.rabbitMqConnected = connected;
  if (!connected) state.consuming = false;
}

function setConsuming(consuming) {
  state.consuming = consuming;
}

function recordMessage(transactionId) {
  state.lastMessageAt = new Date().toISOString();
  state.lastMessageTransactionId = transactionId;
}

function recordError(message) {
  state.lastErrorAt = new Date().toISOString();
  state.lastErrorMessage = message;
}

function getState() {
  return { ...state };
}

module.exports = { setRabbitConnected, setConsuming, recordMessage, recordError, getState };
