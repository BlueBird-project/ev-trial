const fs = require('fs');
const config = require('./config');
const logger = require('./logger');
const contactStore = require('./contactStore');
const { createInternalApi } = require('./internalApi');
const rabbitListener = require('./rabbitListener');

function markHealthy() {
  try {
    fs.writeFileSync(config.healthFile, String(Date.now()));
  } catch (err) {
    // No crítico.
  }
}

// El healthcheck solo exige que el proceso esté vivo y escuchando; el estado detallado de RabbitMQ
// se expone aparte en /status para que el Integration Monitor lo muestre sin tumbar el contenedor.
markHealthy();

const internalApi = createInternalApi();
rabbitListener.start();

const cleanupInterval = setInterval(() => {
  contactStore.cleanupExpired();
}, config.cleanupIntervalMs);

process.on('unhandledRejection', (reason) => {
  logger.error('Promesa rechazada sin manejar', { error: reason instanceof Error ? reason.message : String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('Excepción no capturada', { error: err.message });
});

process.on('SIGTERM', () => {
  logger.info('Apagando email-notifications', { signal: 'SIGTERM' });
  clearInterval(cleanupInterval);
  internalApi.close();
  process.exit(0);
});
