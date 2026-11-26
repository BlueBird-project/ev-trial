const fs = require('fs');
const amqp = require('amqplib');
const config = require('./config');
const logger = require('./logger');
const pool = require('./db');
const { persistEvent } = require('./persistence');
const state = require('./state');
const { createAdminServer } = require('./adminServer');

function markHealthy() {
  try {
    fs.writeFileSync(config.healthFile, String(Date.now()));
  } catch (err) {
    // No crítico.
  }
}

function markUnhealthy() {
  try {
    if (fs.existsSync(config.healthFile)) fs.unlinkSync(config.healthFile);
  } catch (err) {
    // No crítico.
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let reconnectDelay = config.initialReconnectMs;

async function handleMessage(channel, msg) {
  if (!msg) return;

  let event;
  try {
    event = JSON.parse(msg.content.toString('utf8'));
  } catch (err) {
    // Mensaje corrupto en la cola interna: no se puede procesar ni reintentar útilmente, se descarta sin reencolar.
    logger.error('Mensaje de la cola interna no es JSON válido; se descarta', { error: err.message });
    channel.nack(msg, false, false);
    return;
  }

  try {
    const result = await persistEvent(pool, event);
    // ACK únicamente tras confirmar la persistencia en MySQL (incluye el caso "ignoredOutOfOrder": ya se registró en el audit log).
    channel.ack(msg);
    state.recordMessage(event.transactionId);
    logger.info('Evento OCPP persistido', {
      transactionId: event.transactionId,
      eventType: event.eventType,
      connectorNumber: event.connectorNumber,
      created: result.created,
      updated: result.updated,
      ignoredOutOfOrder: result.ignoredOutOfOrder,
    });
  } catch (err) {
    logger.error('Fallo al persistir evento OCPP; se reencola tras una breve espera', {
      error: err.message,
      transactionId: event && event.transactionId,
    });
    state.recordError(err.message);
    await delay(2000); // evita un bucle de reintento inmediato si MySQL está caído
    channel.nack(msg, false, true);
  }
}

async function start() {
  let connection;
  try {
    connection = await amqp.connect(config.rabbitMqUrl);
  } catch (err) {
    logger.error('No se pudo conectar a RabbitMQ; reintentando', { error: err.message, delayMs: reconnectDelay });
    markUnhealthy();
    state.setRabbitConnected(false);
    state.recordError(err.message);
    setTimeout(start, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.maxReconnectMs);
    return;
  }

  reconnectDelay = config.initialReconnectMs; // conexión lograda: reiniciar el backoff
  state.setRabbitConnected(true);

  connection.on('error', (err) => {
    state.recordError(err.message);
    logger.error('Error en la conexión a RabbitMQ', { error: err.message });
  });
  connection.on('close', () => {
    logger.warn('Conexión a RabbitMQ cerrada; reintentando', { delayMs: reconnectDelay });
    markUnhealthy();
    state.setRabbitConnected(false);
    setTimeout(start, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.maxReconnectMs);
  });

  const channel = await connection.createChannel();
  await channel.assertQueue(config.ocppEventsQueue, { durable: true });
  channel.prefetch(1); // procesamiento secuencial: evita condiciones de carrera en la correlación

  logger.info('ocpp-consumer conectado y consumiendo', { queue: config.ocppEventsQueue });
  markHealthy();
  state.setConsuming(true);

  channel.consume(config.ocppEventsQueue, (msg) => {
    handleMessage(channel, msg).catch((err) => {
      logger.error('Error inesperado procesando mensaje', { error: err.message });
    });
  });
}

const adminServer = createAdminServer();

process.on('unhandledRejection', (reason) => {
  logger.error('Promesa rechazada sin manejar', { error: reason instanceof Error ? reason.message : String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('Excepción no capturada', { error: err.message });
});

process.on('SIGTERM', () => {
  logger.info('Apagando ocpp-consumer', { signal: 'SIGTERM' });
  adminServer.close();
  process.exit(0);
});

start();
