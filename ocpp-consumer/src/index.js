const fs = require('fs');
const amqp = require('amqplib');
const config = require('./config');
const logger = require('./logger');
const pool = require('./db');
const { persistEvent } = require('./persistence');
const state = require('./state');
const { createAdminServer } = require('./adminServer');
const { startRealPublisher } = require('./userEvents/realPublisher');

function markHealthy() {
  try {
    fs.writeFileSync(config.healthFile, String(Date.now()));
  } catch (err) {
    // Not critical.
  }
}

function markUnhealthy() {
  try {
    if (fs.existsSync(config.healthFile)) fs.unlinkSync(config.healthFile);
  } catch (err) {
    // Not critical.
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
    // Corrupt message in the internal queue: it cannot be usefully processed or retried, so it is discarded without requeuing.
    logger.error('Message from internal queue is not valid JSON; discarding', { error: err.message });
    channel.nack(msg, false, false);
    return;
  }

  try {
    const result = await persistEvent(pool, event);
    // ACK only after confirming persistence in MySQL (this includes the "ignoredOutOfOrder" case: it was already recorded in the audit log).
    channel.ack(msg);
    state.recordMessage(event.transactionId);
    logger.info('OCPP event persisted', {
      transactionId: event.transactionId,
      eventType: event.eventType,
      connectorNumber: event.connectorNumber,
      created: result.created,
      updated: result.updated,
      ignoredOutOfOrder: result.ignoredOutOfOrder,
    });
  } catch (err) {
    logger.error('Failed to persist OCPP event; requeueing after a short delay', {
      error: err.message,
      transactionId: event && event.transactionId,
    });
    state.recordError(err.message);
    await delay(2000); // avoids an immediate retry loop if MySQL is down
    channel.nack(msg, false, true);
  }
}

async function start() {
  let connection;
  try {
    connection = await amqp.connect(config.rabbitMqUrl);
  } catch (err) {
    logger.error('Could not connect to RabbitMQ; retrying', { error: err.message, delayMs: reconnectDelay });
    markUnhealthy();
    state.setRabbitConnected(false);
    state.recordError(err.message);
    setTimeout(start, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.maxReconnectMs);
    return;
  }

  reconnectDelay = config.initialReconnectMs; // connection succeeded: reset the backoff
  state.setRabbitConnected(true);

  connection.on('error', (err) => {
    state.recordError(err.message);
    logger.error('Error in RabbitMQ connection', { error: err.message });
  });
  connection.on('close', () => {
    logger.warn('RabbitMQ connection closed; retrying', { delayMs: reconnectDelay });
    markUnhealthy();
    state.setRabbitConnected(false);
    setTimeout(start, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, config.maxReconnectMs);
  });

  const channel = await connection.createChannel();
  await channel.assertQueue(config.ocppEventsQueue, { durable: true });
  channel.prefetch(1); // sequential processing: avoids race conditions in the correlation

  logger.info('ocpp-consumer connected and consuming', { queue: config.ocppEventsQueue });
  markHealthy();
  state.setConsuming(true);

  channel.consume(config.ocppEventsQueue, (msg) => {
    handleMessage(channel, msg).catch((err) => {
      logger.error('Unexpected error processing message', { error: err.message });
    });
  });
}

const adminServer = createAdminServer();

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejected promise', { error: reason instanceof Error ? reason.message : String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
});

process.on('SIGTERM', () => {
  logger.info('Shutting down ocpp-consumer', { signal: 'SIGTERM' });
  adminServer.close();
  process.exit(0);
});

start();
startRealPublisher();
