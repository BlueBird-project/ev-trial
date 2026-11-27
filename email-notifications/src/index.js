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
    // Not critical.
  }
}

// The healthcheck only requires the process to be alive and listening; detailed RabbitMQ status
// is exposed separately in /status so the Integration Monitor can show it without killing the container.
markHealthy();

const internalApi = createInternalApi();
rabbitListener.start();

const cleanupInterval = setInterval(() => {
  contactStore.cleanupExpired();
}, config.cleanupIntervalMs);

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejected promise', { error: reason instanceof Error ? reason.message : String(reason) });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
});

process.on('SIGTERM', () => {
  logger.info('Shutting down email-notifications', { signal: 'SIGTERM' });
  clearInterval(cleanupInterval);
  internalApi.close();
  process.exit(0);
});
