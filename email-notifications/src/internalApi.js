// Servidor HTTP interno de email-notifications (solo red Docker `ev-network`, nunca publicado al
// host). Expone: registro de contactos (único endpoint de escritura sensible, protegido con un
// token compartido entre backend y este servicio) y estado/recientes de solo lectura sin PII.
const http = require('http');
const fs = require('fs');
const config = require('./config');
const logger = require('./logger');
const state = require('./state');
const contactStore = require('./contactStore');
const recentLog = require('./recentLog');
const templateStore = require('./templateStore');
const { renderTemplate } = require('./templateRenderer');
const { verifyConnection, sendMail } = require('./mailer');
const { tryCatchUpAfterRegistration, reconcileTransaction } = require('./consumer');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_SESSION_ID_LENGTH = 255;

// Límite global de registros de contacto por minuto (defensa en profundidad: el backend ya limita
// por IP antes de llegar aquí, pero esta API interna no debe confiar ciegamente en el llamante).
const registrationTimestamps = [];
function withinRegistrationRateLimit() {
  const now = Date.now();
  const windowMs = 60 * 1000;
  while (registrationTimestamps.length > 0 && now - registrationTimestamps[0] > windowMs) {
    registrationTimestamps.shift();
  }
  if (registrationTimestamps.length >= config.maxContactRegistrationsPerMinute) return false;
  registrationTimestamps.push(now);
  return true;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10_000) req.destroy(); // límite defensivo: estos cuerpos son siempre pequeños
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('JSON inválido en el cuerpo de la petición'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function createInternalApi() {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/status') {
        const healthy = fs.existsSync(config.healthFile);
        sendJson(res, 200, {
          service: 'email-notifications',
          healthy,
          dryRun: config.dryRun,
          emailMode: config.emailMode,
          realSmtpTestEnabled: config.realSmtpTestEnabled,
          emailRecipientAllowlistSize: config.emailRecipientAllowlist.length,
          smtpHost: config.smtp.host || null,
          // Datos no secretos de la configuración SMTP (nunca user/pass) para el panel SMTP Settings.
          smtpPort: config.smtp.port,
          smtpSecure: config.smtp.secure,
          smtpRequireTls: config.smtp.requireTls,
          smtpFrom: config.smtp.from,
          issueCodeAllowlistSize: config.issueCodeAllowlist.length,
          issueTestCodesEnabled: config.issueTestCodesEnabled,
          ...state.getState(),
          ...contactStore.getCounts(),
        });
        return;
      }

      if (req.method === 'GET' && req.url === '/internal/notifications/recent') {
        sendJson(res, 200, { recent: recentLog.getRecent() });
        return;
      }

      if (req.method === 'POST' && req.url === '/internal/reconcile') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'No autorizado' });
          return;
        }
        const body = await readJsonBody(req);
        if (!body.transactionId) {
          sendJson(res, 400, { error: 'transactionId es obligatorio' });
          return;
        }
        const result = await reconcileTransaction(body.transactionId);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && req.url === '/internal/smtp/verify') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'No autorizado' });
          return;
        }
        const result = await verifyConnection();
        sendJson(res, result.ok ? 200 : 502, result);
        return;
      }

      // Vista previa de plantilla (FASE 1): renderiza variables sin enviar ningún correo. Acepta
      // HTML/asunto todavía sin guardar, para poder previsualizar mientras se edita.
      if (req.method === 'POST' && req.url === '/internal/templates/render') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'No autorizado' });
          return;
        }
        const body = await readJsonBody(req);
        const rendered = renderTemplate({
          subject: body.subject || '',
          bodyHtml: body.bodyHtml || '',
          bodyText: body.bodyText,
          variables: body.variables || {},
        });
        sendJson(res, 200, { subject: rendered.subject, html: rendered.html, text: rendered.text });
        return;
      }

      // Envío manual de prueba (FASE 3): sin encuesta, sin pago, sin evento OCPP. Reutiliza
      // EXACTAMENTE el mismo mailer.sendMail (mismas salvaguardas: dry-run, modo, rate limit,
      // allowlist opcional). El destinatario NUNCA se persiste; solo viaja en esta petición.
      if (req.method === 'POST' && req.url === '/internal/send-test') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'No autorizado' });
          return;
        }
        if (!withinRegistrationRateLimit()) {
          sendJson(res, 429, { error: 'Demasiados envíos de prueba en poco tiempo; inténtalo de nuevo en un minuto' });
          return;
        }
        const body = await readJsonBody(req);
        const { templateId, to, variables } = body;
        if (!templateId || !to || typeof to !== 'string' || to.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(to)) {
          sendJson(res, 400, { error: 'templateId y un destinatario (to) válido son obligatorios' });
          return;
        }
        const template = await templateStore.getTemplateById(templateId);
        if (!template) {
          sendJson(res, 404, { error: 'Plantilla no encontrada' });
          return;
        }
        const rendered = renderTemplate({
          subject: template.subject,
          bodyHtml: template.body_html,
          bodyText: template.body_text,
          variables: variables || {},
        });
        try {
          const result = await sendMail({ to, subject: rendered.subject, html: rendered.html, text: rendered.text });
          recentLog.push({ transactionId: 'manual-test', notificationType: 'session_started', status: result.simulated ? 'simulated' : 'sent', ramCleared: null });
          sendJson(res, 200, { status: result.simulated ? 'simulated' : 'sent' });
        } catch (err) {
          recentLog.push({ transactionId: 'manual-test', notificationType: 'session_started', status: 'failed', ramCleared: null });
          sendJson(res, 502, { error: err.message });
        }
        return;
      }

      if (req.method === 'POST' && req.url === '/internal/contacts') {
        if (!config.internalServiceToken) {
          sendJson(res, 503, { error: 'email-notifications deshabilitado: falta configurar INTERNAL_SERVICE_TOKEN' });
          return;
        }
        if (req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'No autorizado' });
          return;
        }
        if (!withinRegistrationRateLimit()) {
          sendJson(res, 429, { error: 'Demasiados registros de contacto en poco tiempo; inténtalo de nuevo en un minuto' });
          return;
        }

        const body = await readJsonBody(req);
        const { trialSessionId, email, consent } = body;

        if (!trialSessionId || typeof trialSessionId !== 'string' || trialSessionId.length > MAX_SESSION_ID_LENGTH) {
          sendJson(res, 400, { error: 'trialSessionId inválido' });
          return;
        }
        if (!email || typeof email !== 'string' || email.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(email)) {
          sendJson(res, 400, { error: 'email inválido' });
          return;
        }
        if (consent !== true) {
          sendJson(res, 400, { error: 'consent debe ser true (consentimiento explícito obligatorio)' });
          return;
        }

        const registered = contactStore.registerContact(trialSessionId, email, consent);
        // Cubre la condición de carrera: el evento 'started' pudo haber llegado ANTES de este registro.
        tryCatchUpAfterRegistration(trialSessionId).catch((err) => {
          logger.error('Fallo en catch-up tras registrar contacto', { error: err.message });
        });

        sendJson(res, 200, { registered });
        return;
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      logger.error('Error en internalApi', { error: err.message, url: req.url });
      sendJson(res, 400, { error: err.message });
    }
  });

  server.listen(config.internalPort, '0.0.0.0', () => {
    logger.info('Servidor interno de email-notifications escuchando', { port: config.internalPort });
  });

  return server;
}

module.exports = { createInternalApi };
