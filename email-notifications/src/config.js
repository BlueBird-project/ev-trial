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

// Lee un secreto desde archivo (preferido, p. ej. Docker secrets) o variable de entorno directa
// (solo desarrollo). Mismo patrón que mqtt-bridge/src/config.js para MQTT_PASSWORD_FILE.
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

const VALID_EMAIL_MODES = ['local_demo', 'local_real_smtp_test', 'ewh_production'];
const emailMode = VALID_EMAIL_MODES.includes(process.env.EMAIL_MODE) ? process.env.EMAIL_MODE : 'local_demo';

module.exports = {
  rabbitMqUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672',
  // Fanout compartido con ocpp-consumer (ver mqtt-bridge/src/rabbitmq.js): ambos reciben todos los
  // eventos sin competir por los mismos mensajes.
  ocppEventsExchange: process.env.OCPP_EVENTS_EXCHANGE || 'ocpp_manager_events_fanout',
  notificationsQueue: process.env.OCPP_NOTIFICATIONS_QUEUE || 'ocpp_manager_events_notifications',
  db: {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'root',
    database: process.env.DB_NAME || 'ev_trial_demo',
  },
  healthFile: process.env.EMAIL_NOTIFICATIONS_HEALTH_FILE || '/tmp/email-notifications-healthy',
  initialReconnectMs: Number(process.env.EMAIL_NOTIFICATIONS_INITIAL_RECONNECT_MS || 1000),
  maxReconnectMs: Number(process.env.EMAIL_NOTIFICATIONS_MAX_RECONNECT_MS || 30000),
  internalPort: Number(process.env.INTERNAL_PORT || 8084),
  // Protege los endpoints de escritura sensibles (registro de contactos, reconciliación). El resto
  // de endpoints internos (solo lectura, sin PII) confían en el aislamiento de red Docker, igual
  // que el resto de servicios internos del proyecto (mqtt-bridge/ocpp-consumer no añaden token a /status).
  internalServiceToken: process.env.INTERNAL_SERVICE_TOKEN || '',

  // --- Modo de email (Prioridad 3): decide qué salvaguardas adicionales aplican al enviar. ---
  // 'local_demo'           -> Mailpit, destinatarios ficticios, nunca sale a Internet.
  // 'local_real_smtp_test' -> SMTP real de pruebas, EXIGE allowlist de destinatarios + activación explícita.
  // 'ewh_production'       -> SMTP real de EWH, sin Mailpit, sin simuladores, secretos obligatorios.
  emailMode,
  // Por defecto, DRY RUN: nunca se envían correos reales sin configuración explícita, en NINGÚN modo.
  dryRun: process.env.EMAIL_DRY_RUN !== 'false',
  // Segunda activación explícita, exigida SOLO en local_real_smtp_test (además de dryRun=false):
  // evita que un simple cambio de SMTP_HOST empiece a mandar correos reales sin querer.
  realSmtpTestEnabled: process.env.ENABLE_REAL_SMTP_TEST === 'true',
  // Allowlist de destinatarios OPCIONAL: si está vacía (por defecto), se acepta cualquier dirección
  // con formato válido introducida dinámicamente en el formulario (PaymentPage). Rellenarla solo
  // restringe aún más las pruebas (nunca es obligatoria para el funcionamiento normal autorizado).
  emailRecipientAllowlist: parseAllowlist(process.env.EMAIL_RECIPIENT_ALLOWLIST),
  // Límites anti-abuso (evitan que destinatarios dinámicos conviertan el servicio en un relay SMTP
  // público): tope de correos REALES por hora y de registros de contacto por minuto.
  maxRealSendsPerHour: Number(process.env.MAX_REAL_SENDS_PER_HOUR || 20),
  maxContactRegistrationsPerMinute: Number(process.env.MAX_CONTACT_REGISTRATIONS_PER_MINUTE || 30),

  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', // true = TLS directo (típicamente puerto 465)
    // STARTTLS: por defecto exigido (true) salvo que se desactive explícitamente para el Mailpit
    // local (que no soporta TLS). Nunca se desactiva la validación de certificados (ver abajo).
    requireTls: process.env.SMTP_REQUIRE_TLS !== 'false',
    user: process.env.SMTP_USER || '',
    pass: readSecret(process.env.SMTP_PASS, process.env.SMTP_PASS_FILE) || '',
    from: process.env.SMTP_FROM || 'bluebird-ev-trial@example.com',
    connectionTimeoutMs: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS || 10000),
    greetingTimeoutMs: Number(process.env.SMTP_GREETING_TIMEOUT_MS || 10000),
    socketTimeoutMs: Number(process.env.SMTP_SOCKET_TIMEOUT_MS || 20000),
  },
  // TTLs conservadores EXCLUSIVAMENTE para desarrollo. La política máxima definitiva de retención en
  // RAM sigue pendiente de aprobación de EWH; no usar estos valores como referencia de producción.
  pendingContactTtlMinutes: Number(process.env.PENDING_CONTACT_TTL_MINUTES || 180),
  activeSessionTtlMinutes: Number(process.env.ACTIVE_SESSION_TTL_MINUTES || 720),
  cleanupIntervalMs: Number(process.env.CLEANUP_INTERVAL_MS || 5 * 60 * 1000),
  // Allowlist de códigos de incidencia habilitados para generar notificación. Vacía por defecto:
  // Jorit/Mona todavía deben confirmar los códigos definitivos (ver docs/PENDING_DECISIONS.md).
  issueCodeAllowlist: parseAllowlist(process.env.ISSUE_CODE_ALLOWLIST),
  // Códigos ficticios activables SOLO en pruebas locales, nunca contra sandbox/producción.
  issueTestCodesEnabled: process.env.ISSUE_TEST_CODES_ENABLED === 'true',
};

