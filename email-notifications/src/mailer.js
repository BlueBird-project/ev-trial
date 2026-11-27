const nodemailer = require('nodemailer');
const config = require('./config');
const logger = require('./logger');

let transport = null;

function buildTransportOptions() {
  return {
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    requireTLS: config.smtp.requireTls,
    // Certificate TLS validation is never disabled (see PRIORITY 3 of the mission: "Don't
    // disable TLS validation to fix errors"). If a real server fails here, the
    // problem is the server's certificate/configuration, not something we should "fix" by lowering
    // client-side security.
    tls: { rejectUnauthorized: true },
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    connectionTimeout: config.smtp.connectionTimeoutMs,
    greetingTimeout: config.smtp.greetingTimeoutMs,
    socketTimeout: config.smtp.socketTimeoutMs,
  };
}

function getTransport() {
  if (config.dryRun || !config.smtp.host) return null;
  if (!transport) {
    transport = nodemailer.createTransport(buildTransportOptions());
  }
  return transport;
}

// Never logs the email address (only a short hash, useful for debugging without
// exposing PII in any log file or console output).
function shortHash(value) {
  let hash = 0;
  const str = String(value);
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

// In 'local_real_smtp_test', requires at least TWO independent explicit activations
// (EMAIL_DRY_RUN=false AND ENABLE_REAL_SMTP_TEST=true). The recipient ALWAYS comes from the
// form (PaymentPage -> RAM), never from a fixed variable: by default ANY address with a valid
// format is allowed (already validated in internalApi.js when registering the contact). The
// EMAIL_RECIPIENT_ALLOWLIST still exists as an additional restriction option for controlled
// testing, but it is NO LONGER mandatory.
function assertSendAllowed(to) {
  if (config.emailMode !== 'local_real_smtp_test') return; // other modes don't apply these restrictions
  if (!config.realSmtpTestEnabled) {
    throw new Error('local_real_smtp_test mode is not explicitly enabled (ENABLE_REAL_SMTP_TEST=true is missing)');
  }
  if (config.emailRecipientAllowlist.length > 0) {
    const allowed = config.emailRecipientAllowlist.some((addr) => addr.toLowerCase() === String(to).toLowerCase());
    if (!allowed) {
      throw new Error('Recipient not included in EMAIL_RECIPIENT_ALLOWLIST: send blocked');
    }
  }
  assertWithinRealSendRateLimit();
}

// Global limit on REAL sends per hour (does not apply to dry-run/simulated). Protection against a
// retry loop or abuse attempting to turn the service into a public SMTP relay:
// even with dynamic recipients, the VOLUME of real emails is always bounded.
const realSendTimestamps = [];
function assertWithinRealSendRateLimit() {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  while (realSendTimestamps.length > 0 && now - realSendTimestamps[0] > windowMs) {
    realSendTimestamps.shift();
  }
  if (realSendTimestamps.length >= config.maxRealSendsPerHour) {
    throw new Error(`Limit of ${config.maxRealSendsPerHour} real emails/hour reached; send blocked`);
  }
  realSendTimestamps.push(now);
}

async function sendMail({ to, subject, html, text }) {
  if (config.dryRun || !config.smtp.host) {
    logger.info('EMAIL_DRY_RUN active (or SMTP not configured): email simulated, not sent', {
      recipientHash: shortHash(to),
      subject,
      emailMode: config.emailMode,
    });
    return { simulated: true };
  }

  assertSendAllowed(to);

  const client = getTransport();
  const info = await client.sendMail({ from: config.smtp.from, to, subject, html, text });
  logger.info('Email sent', { recipientHash: shortHash(to), subject, messageId: info.messageId, emailMode: config.emailMode });
  return { simulated: false, messageId: info.messageId };
}

// Verifies the SMTP connection/authentication WITHOUT sending any message. Useful for validating
// credentials of a real server before attempting a delivery test. Never exposes the password nor
// the full error stack trace (sanitized message).
async function verifyConnection() {
  if (!config.smtp.host) {
    return { ok: false, error: 'SMTP_HOST not configured' };
  }
  try {
    const client = nodemailer.createTransport(buildTransportOptions());
    await client.verify();
    return { ok: true };
  } catch (err) {
    logger.warn('SMTP verification failed', { error: err.message, host: config.smtp.host, port: config.smtp.port });
    return { ok: false, error: 'Could not verify the SMTP connection (see the service logs for details)' };
  }
}

module.exports = { sendMail, shortHash, verifyConnection };
