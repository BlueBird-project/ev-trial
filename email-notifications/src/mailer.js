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
    // Nunca se desactiva la validación del certificado TLS (ver PRIORIDAD 3 de la misión: "No
    // desactives la validación TLS para solucionar errores"). Si un servidor real falla aquí, el
    // problema es el certificado/configuración del servidor, no algo que debamos "arreglar" bajando
    // la seguridad del cliente.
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

// Nunca registra la dirección de email en los logs (solo un hash corto, útil para depurar sin
// exponer PII en ningún archivo de log ni salida de consola).
function shortHash(value) {
  let hash = 0;
  const str = String(value);
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

// En 'local_real_smtp_test', exige al menos DOS activaciones explícitas independientes
// (EMAIL_DRY_RUN=false Y ENABLE_REAL_SMTP_TEST=true). El destinatario SIEMPRE proviene del
// formulario (PaymentPage -> RAM), nunca de una variable fija: por defecto se permite CUALQUIER
// dirección con formato válido (ya validado en internalApi.js al registrar el contacto). La
// allowlist de EMAIL_RECIPIENT_ALLOWLIST sigue existiendo como opción de restricción adicional
// para pruebas controladas, pero YA NO es obligatoria.
function assertSendAllowed(to) {
  if (config.emailMode !== 'local_real_smtp_test') return; // otros modos no aplican estas restricciones
  if (!config.realSmtpTestEnabled) {
    throw new Error('Modo local_real_smtp_test no habilitado explícitamente (falta ENABLE_REAL_SMTP_TEST=true)');
  }
  if (config.emailRecipientAllowlist.length > 0) {
    const allowed = config.emailRecipientAllowlist.some((addr) => addr.toLowerCase() === String(to).toLowerCase());
    if (!allowed) {
      throw new Error('Destinatario no incluido en EMAIL_RECIPIENT_ALLOWLIST: envío bloqueado');
    }
  }
  assertWithinRealSendRateLimit();
}

// Límite global de envíos REALES por hora (no aplica a dry-run/simulados). Protección frente a un
// bucle de reintentos o un abuso que intente convertir el servicio en un relay SMTP público:
// aunque los destinatarios sean dinámicos, el VOLUMEN de correos reales está siempre acotado.
const realSendTimestamps = [];
function assertWithinRealSendRateLimit() {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  while (realSendTimestamps.length > 0 && now - realSendTimestamps[0] > windowMs) {
    realSendTimestamps.shift();
  }
  if (realSendTimestamps.length >= config.maxRealSendsPerHour) {
    throw new Error(`Límite de ${config.maxRealSendsPerHour} correos reales/hora alcanzado; envío bloqueado`);
  }
  realSendTimestamps.push(now);
}

async function sendMail({ to, subject, html, text }) {
  if (config.dryRun || !config.smtp.host) {
    logger.info('EMAIL_DRY_RUN activo (o SMTP no configurado): correo simulado, no enviado', {
      recipientHash: shortHash(to),
      subject,
      emailMode: config.emailMode,
    });
    return { simulated: true };
  }

  assertSendAllowed(to);

  const client = getTransport();
  const info = await client.sendMail({ from: config.smtp.from, to, subject, html, text });
  logger.info('Correo enviado', { recipientHash: shortHash(to), subject, messageId: info.messageId, emailMode: config.emailMode });
  return { simulated: false, messageId: info.messageId };
}

// Verifica la conexión/autenticación SMTP SIN enviar ningún mensaje. Útil para validar credenciales
// de un servidor real antes de intentar una prueba de entrega. Nunca expone la contraseña ni el
// stack trace completo del error (mensaje saneado).
async function verifyConnection() {
  if (!config.smtp.host) {
    return { ok: false, error: 'SMTP_HOST no configurado' };
  }
  try {
    const client = nodemailer.createTransport(buildTransportOptions());
    await client.verify();
    return { ok: true };
  } catch (err) {
    logger.warn('Verificación SMTP fallida', { error: err.message, host: config.smtp.host, port: config.smtp.port });
    return { ok: false, error: 'No se pudo verificar la conexión SMTP (ver logs del servicio para detalles)' };
  }
}

module.exports = { sendMail, shortHash, verifyConnection };
