// Consumidor RabbitMQ de email-notifications: cola propia (fanout), independiente de ocpp-consumer.
const amqp = require('amqplib');
const config = require('./config');
const logger = require('./logger');
const state = require('./state');
const { handleEvent } = require('./consumer');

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
    logger.error('Mensaje de la cola interna no es JSON válido; se descarta', { error: err.message });
    channel.nack(msg, false, false);
    return;
  }

  try {
    await handleEvent(event);
    channel.ack(msg);
    state.recordEvent(event.eventType);
  } catch (err) {
    logger.error('Fallo procesando evento de notificaciones; se reencola tras una breve espera', {
      error: err.message,
      transactionId: event && event.transactionId,
    });
    state.recordError(err.message);
    await delay(2000);
    channel.nack(msg, false, true);
  }
}

async function start() {
  let connection;
  try {
    connection = await amqp.connect(config.rabbitMqUrl);
  } catch (err) {
    logger.error('No se pudo conectar a RabbitMQ; reintentando', { error: err.message, delayMs: reconnectDelay });
    state.setRabbitConnected(false);
    state.recordError(err.message);
    setTimeout(start, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.maxReconnectMs);
    return;
  }

  reconnectDelay = config.initialReconnectMs;
  state.setRabbitConnected(true);

  connection.on('error', (err) => {
    state.recordError(err.message);
    logger.error('Error en la conexión a RabbitMQ', { error: err.message });
  });
  connection.on('close', () => {
    logger.warn('Conexión a RabbitMQ cerrada; reintentando', { delayMs: reconnectDelay });
    state.setRabbitConnected(false);
    setTimeout(start, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.maxReconnectMs);
  });

  const channel = await connection.createChannel();
  await channel.assertExchange(config.ocppEventsExchange, 'fanout', { durable: true });
  await channel.assertQueue(config.notificationsQueue, { durable: true });
  await channel.bindQueue(config.notificationsQueue, config.ocppEventsExchange, '');
  channel.prefetch(1);

  logger.info('email-notifications conectado y consumiendo', { queue: config.notificationsQueue });
  state.setConsuming(true);

  channel.consume(config.notificationsQueue, (msg) => {
    handleMessage(channel, msg).catch((err) => {
      logger.error('Error inesperado procesando mensaje', { error: err.message });
    });
  });
}

module.exports = { start };
