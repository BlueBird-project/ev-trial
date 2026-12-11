require('dotenv').config();
const fs = require('fs');

function parseAllowlist(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

// Reads a secret from a file (preferred, e.g. Docker secrets) or directly from an environment
// variable (development only). Same pattern as mqtt-bridge/src/config.js for MQTT_PASSWORD_FILE.
function readSecret(envValue, fileEnvValue) {
  if (fileEnvValue) {
    try {
      const content = fs.readFileSync(fileEnvValue, 'utf8').trim();
      return content.length > 0 ? content : undefined;
    } catch {
      return undefined;
    }
  }
  if (envValue && envValue.trim().length > 0) return envValue.trim();
  return undefined;
}

function buildRabbitMqUrl() {
  const user = process.env.RABBITMQ_USER;
  const password = readSecret(process.env.RABBITMQ_PASSWORD, process.env.RABBITMQ_PASSWORD_FILE);
  if (user && password) {
    const host = process.env.RABBITMQ_HOST || 'rabbitmq';
    const port = process.env.RABBITMQ_PORT || '5672';
    return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}`;
  }
  return process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';
}

const VALID_EMAIL_MODES = ['local_demo', 'local_real_smtp_test', 'ewh_production'];
const emailMode = VALID_EMAIL_MODES.includes(process.env.EMAIL_MODE) ? process.env.EMAIL_MODE : 'local_demo';

module.exports = {
  rabbitMqUrl: buildRabbitMqUrl(),
  // Fanout shared with ocpp-consumer (see mqtt-bridge/src/rabbitmq.js): both receive all
  // events without competing for the same messages.
  ocppEventsExchange: process.env.OCPP_EVENTS_EXCHANGE || 'ocpp_manager_events_fanout',
  notificationsQueue: process.env.OCPP_NOTIFICATIONS_QUEUE || 'ocpp_manager_events_notifications',
  db: {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: readSecret(process.env.DB_PASSWORD, process.env.DB_PASSWORD_FILE) || 'root',
    database: process.env.DB_NAME || 'ev_trial_demo',
  },
  healthFile: process.env.EMAIL_NOTIFICATIONS_HEALTH_FILE || '/tmp/email-notifications-healthy',
  initialReconnectMs: Number(process.env.EMAIL_NOTIFICATIONS_INITIAL_RECONNECT_MS || 1000),
  maxReconnectMs: Number(process.env.EMAIL_NOTIFICATIONS_MAX_RECONNECT_MS || 30000),
  internalPort: Number(process.env.INTERNAL_PORT || 8084),
  // Protects the sensitive write endpoints (contact registration, reconciliation). The other
  // internal endpoints (read-only, no PII) rely on Docker network isolation, same as
  // the project's other internal services (mqtt-bridge/ocpp-consumer don't add a token to /status).
  internalServiceToken: readSecret(process.env.INTERNAL_SERVICE_TOKEN, process.env.INTERNAL_SERVICE_TOKEN_FILE) || '',

  // --- Email mode (Priority 3): decides which additional safeguards apply when sending. ---
  // 'local_demo'           -> Mailpit, fake recipients, never reaches the Internet.
  // 'local_real_smtp_test' -> real test SMTP, REQUIRES a recipient allowlist + explicit activation.
  // 'ewh_production'       -> real EWH SMTP, no Mailpit, no simulators, secrets mandatory.
  emailMode,
  // Defaults to DRY RUN: real emails are never sent without explicit configuration, in ANY mode.
  dryRun: process.env.EMAIL_DRY_RUN !== 'false',
  // Second explicit activation, required ONLY in local_real_smtp_test (in addition to dryRun=false):
  // prevents a simple SMTP_HOST change from accidentally starting to send real emails.
  realSmtpTestEnabled: process.env.ENABLE_REAL_SMTP_TEST === 'true',
  // OPTIONAL recipient allowlist: if empty (default), any address with a valid format
  // entered dynamically in the form (PaymentPage) is accepted. Populating it only
  // further restricts testing (never mandatory for normal authorized operation).
  emailRecipientAllowlist: parseAllowlist(process.env.EMAIL_RECIPIENT_ALLOWLIST),
  // Anti-abuse limits (prevent dynamic recipients from turning the service into a public SMTP
  // relay): cap on REAL emails per hour and on contact registrations per minute.
  maxRealSendsPerHour: Number(process.env.MAX_REAL_SENDS_PER_HOUR || 20),
  maxContactRegistrationsPerMinute: Number(process.env.MAX_CONTACT_REGISTRATIONS_PER_MINUTE || 30),

  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', // true = direct TLS (typically port 465)
    // STARTTLS: required by default (true) unless explicitly disabled for the local
    // Mailpit (which doesn't support TLS). Certificate validation is never disabled (see below).
    requireTls: process.env.SMTP_REQUIRE_TLS !== 'false',
    user: process.env.SMTP_USER || '',
    pass: readSecret(process.env.SMTP_PASS, process.env.SMTP_PASS_FILE) || '',
    from: process.env.SMTP_FROM || 'bluebird-ev-trial@example.com',
    connectionTimeoutMs: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS || 10000),
    greetingTimeoutMs: Number(process.env.SMTP_GREETING_TIMEOUT_MS || 10000),
    socketTimeoutMs: Number(process.env.SMTP_SOCKET_TIMEOUT_MS || 20000),
  },
  // Conservative TTLs for development ONLY. The final definitive RAM retention policy is
  // still pending EWH approval; do not use these values as a production reference.
  pendingContactTtlMinutes: Number(process.env.PENDING_CONTACT_TTL_MINUTES || 180),
  activeSessionTtlMinutes: Number(process.env.ACTIVE_SESSION_TTL_MINUTES || 720),
  cleanupIntervalMs: Number(process.env.CLEANUP_INTERVAL_MS || 5 * 60 * 1000),
  // Allowlist of issue codes enabled to generate a notification. Empty by default:
  // Jorit/Mona still need to confirm the final codes (see docs/PENDING_DECISIONS.md).
  issueCodeAllowlist: parseAllowlist(process.env.ISSUE_CODE_ALLOWLIST),
  // Fake codes enabled ONLY for local testing, never against sandbox/production.
  issueTestCodesEnabled: process.env.ISSUE_TEST_CODES_ENABLED === 'true',
};

