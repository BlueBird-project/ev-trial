// Internal HTTP server for email-notifications (Docker network `ev-network` only, never published
// to the host). Exposes: contact registration (the only sensitive write endpoint, protected with a
// token shared between the backend and this service) and read-only status/recent data with no PII.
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

// Global limit on contact registrations per minute (defense in depth: the backend already limits
// by IP before reaching here, but this internal API must not blindly trust the caller).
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
      if (raw.length > 10_000) req.destroy(); // defensive limit: these bodies are always small
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON in request body'));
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
          // Non-secret SMTP configuration data (never user/pass) for the SMTP Settings panel.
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
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        if (!body.transactionId) {
          sendJson(res, 400, { error: 'transactionId is required' });
          return;
        }
        const result = await reconcileTransaction(body.transactionId);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && req.url === '/internal/smtp/verify') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        const result = await verifyConnection();
        sendJson(res, result.ok ? 200 : 502, result);
        return;
      }

      // Template preview (Phase 1): renders variables without sending any email. Accepts
      // HTML/subject not yet saved, so previews can be shown while editing.
      if (req.method === 'POST' && req.url === '/internal/templates/render') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'Unauthorized' });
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

      // Manual test send (PHASE 3): no survey, no payment, no OCPP event. Reuses
      // EXACTLY the same mailer.sendMail (same safeguards: dry-run, mode, rate limit,
      // optional allowlist). The recipient is NEVER persisted; it only travels within this request.
      if (req.method === 'POST' && req.url === '/internal/send-test') {
        if (!config.internalServiceToken || req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        if (!withinRegistrationRateLimit()) {
          sendJson(res, 429, { error: 'Too many test sends in a short time; try again in a minute' });
          return;
        }
        const body = await readJsonBody(req);
        const { templateId, to, variables } = body;
        if (!templateId || !to || typeof to !== 'string' || to.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(to)) {
          sendJson(res, 400, { error: 'templateId and a valid recipient (to) are required' });
          return;
        }
        const template = await templateStore.getTemplateById(templateId);
        if (!template) {
          sendJson(res, 404, { error: 'Template not found' });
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
          sendJson(res, 503, { error: 'email-notifications disabled: INTERNAL_SERVICE_TOKEN is not configured' });
          return;
        }
        if (req.headers['x-internal-token'] !== config.internalServiceToken) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        if (!withinRegistrationRateLimit()) {
          sendJson(res, 429, { error: 'Too many contact registrations in a short time; try again in a minute' });
          return;
        }

        const body = await readJsonBody(req);
        const { trialSessionId, email, consent } = body;

        if (!trialSessionId || typeof trialSessionId !== 'string' || trialSessionId.length > MAX_SESSION_ID_LENGTH) {
          sendJson(res, 400, { error: 'Invalid trialSessionId' });
          return;
        }
        if (!email || typeof email !== 'string' || email.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(email)) {
          sendJson(res, 400, { error: 'Invalid email' });
          return;
        }
        if (consent !== true) {
          sendJson(res, 400, { error: 'consent must be true (explicit consent is required)' });
          return;
        }

        const registered = contactStore.registerContact(trialSessionId, email, consent);
        // Covers the race condition: the 'started' event may have arrived BEFORE this registration.
        tryCatchUpAfterRegistration(trialSessionId).catch((err) => {
          logger.error('Catch-up failed after registering contact', { error: err.message });
        });

        sendJson(res, 200, { registered });
        return;
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      logger.error('Error in internalApi', { error: err.message, url: req.url });
      sendJson(res, 400, { error: err.message });
    }
  });

  server.listen(config.internalPort, '0.0.0.0', () => {
    logger.info('email-notifications internal server listening', { port: config.internalPort });
  });

  return server;
}

module.exports = { createInternalApi };
