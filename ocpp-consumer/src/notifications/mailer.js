const nodemailer = require('nodemailer');
const config = require('./config');
const logger = require('../logger');

function createTransport() {
  if (config.dryRun) return null;
  return nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
}

// Never logs the email address (only a short hash, useful for debugging without exposing PII).
function shortHash(value) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

async function sendMail({ to, subject, text }) {
  if (config.dryRun || !config.smtp.host) {
    logger.info('EMAIL_DRY_RUN active (or SMTP not configured): simulated email, not sent', {
      recipientHash: shortHash(to),
      subject,
    });
    return { simulated: true };
  }

  const transport = createTransport();
  const info = await transport.sendMail({ from: config.smtp.from, to, subject, text });
  logger.info('Email sent', { recipientHash: shortHash(to), subject, messageId: info.messageId });
  return { simulated: false, messageId: info.messageId };
}

module.exports = { sendMail, shortHash };
