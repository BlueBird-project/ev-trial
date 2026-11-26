// Reenvío de eventos OCPP validados hacia el RabbitMQ INTERNO del proyecto (infraestructura propia).
// Esto NO es una publicación hacia el sandbox de EWH: mqtt-bridge sigue siendo de solo lectura frente a EWH.
//
// Topología: se publica a un exchange FANOUT, con dos colas duraderas vinculadas:
//  - config.ocppEventsQueue        -> consumida por ocpp-consumer (persistencia/correlación).
//  - config.ocppNotificationsQueue -> consumida por email-notifications (avisos al conductor).
// Así ambos servicios reciben TODOS los eventos sin competir por los mismos mensajes (lo que
// ocurriría si ambos consumieran la misma cola con round-robin de AMQP).
const amqp = require('amqplib');
const config = require('./config');
const logger = require('./logger');

let channelPromise = null;

async function getChannel() {
  if (channelPromise) return channelPromise;

  channelPromise = (async () => {
    const conn = await amqp.connect(config.rabbitMqUrl);
    conn.on('error', (err) => logger.error('Error en la conexión a RabbitMQ interno', { error: err.message }));
    conn.on('close', () => {
      logger.warn('Conexión a RabbitMQ interno cerrada');
      channelPromise = null;
    });
    const channel = await conn.createConfirmChannel();
    await channel.assertExchange(config.ocppEventsExchange, 'fanout', { durable: true });
    await channel.assertQueue(config.ocppEventsQueue, { durable: true });
    await channel.bindQueue(config.ocppEventsQueue, config.ocppEventsExchange, '');
    await channel.assertQueue(config.ocppNotificationsQueue, { durable: true });
    await channel.bindQueue(config.ocppNotificationsQueue, config.ocppEventsExchange, '');
    logger.info('Conectado a RabbitMQ interno', {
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

// Devuelve true/false según si el reenvío a la cola interna tuvo éxito; nunca lanza.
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
    logger.error('No se pudo reenviar el evento OCPP a la cola interna', {
      error: err.message,
      transactionId: event.transactionId,
    });
    return false;
  }
}

module.exports = { forwardOcppEvent };
