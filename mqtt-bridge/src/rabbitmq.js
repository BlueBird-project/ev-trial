// Forwarding of validated OCPP events to the project's INTERNAL RabbitMQ (our own infrastructure).
// This is NOT a publication to the EWH sandbox: mqtt-bridge remains read-only with respect to EWH.
//
// Topology: publishes to a FANOUT exchange, with two bound durable queues:
//  - config.ocppEventsQueue        -> consumed by ocpp-consumer (persistence/correlation).
//  - config.ocppNotificationsQueue -> consumed by email-notifications (driver notifications).
// This way both services receive ALL events without competing for the same messages (which
// would happen if both consumed the same queue with AMQP round-robin).
const amqp = require('amqplib');
const config = require('./config');
const logger = require('./logger');

let channelPromise = null;

async function getChannel() {
  if (channelPromise) return channelPromise;

  channelPromise = (async () => {
    const conn = await amqp.connect(config.rabbitMqUrl);
    conn.on('error', (err) => logger.error('Error in internal RabbitMQ connection', { error: err.message }));
    conn.on('close', () => {
      logger.warn('Internal RabbitMQ connection closed');
      channelPromise = null;
    });
    const channel = await conn.createConfirmChannel();
    await channel.assertExchange(config.ocppEventsExchange, 'fanout', { durable: true });
    await channel.assertQueue(config.ocppEventsQueue, { durable: true });
    await channel.bindQueue(config.ocppEventsQueue, config.ocppEventsExchange, '');
    await channel.assertQueue(config.ocppNotificationsQueue, { durable: true });
    await channel.bindQueue(config.ocppNotificationsQueue, config.ocppEventsExchange, '');
    logger.info('Connected to internal RabbitMQ', {
      exchange: config.ocppEventsExchange,
      queues: [config.ocppEventsQueue, config.ocppNotificationsQueue],
    });
    return channel;
  })();

  try {
    return await channelPromise;
  } catch (err) {
    channelPromise = null;
    throw err;
  }
}

// Returns true/false depending on whether forwarding to the internal queue succeeded; never throws.
async function forwardOcppEvent(event) {
  try {
    const channel = await getChannel();
    const payload = Buffer.from(JSON.stringify(event));
    await new Promise((resolve, reject) => {
      channel.publish(config.ocppEventsExchange, '', payload, { persistent: true, contentType: 'application/json' }, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
    return true;
  } catch (err) {
    logger.error('Could not forward the OCPP event to the internal queue', {
      error: err.message,
      transactionId: event.transactionId,
    });
    return false;
  }
}

module.exports = { forwardOcppEvent };
