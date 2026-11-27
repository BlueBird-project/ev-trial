import http from 'http';
import crypto from 'crypto';
import sanitizeHtml from 'sanitize-html';
import { randomUUID } from 'crypto';
import { Request, Response, NextFunction, Express } from 'express';
import type { Pool } from 'mysql2/promise';

// Email template sanitization (same library and criteria as karno-mail-service, adapted:
// no image support because we don't have our own media upload endpoint). Never allows
// <script>, on* handlers, or javascript: URIs.
const TEMPLATE_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'a', 'span', 'div', 'blockquote', 'hr'],
  allowedAttributes: {
    '*': ['style'],
    a: ['href', 'target', 'rel'],
  },
  allowedStyles: {
    '*': {
      color: [/.*/],
      'text-align': [/^(left|right|center|justify)$/],
    },
  },
  transformTags: {
    a: (_tagName, attribs) => ({
      tagName: 'a',
      attribs: { href: attribs.href || '#', target: '_blank', rel: 'noopener noreferrer' },
    }),
  },
};

function sanitizeTemplateHtml(html: string): string {
  return sanitizeHtml(html || '', TEMPLATE_SANITIZE_OPTIONS);
}

// --- Configuration (via environment variables, no hardcoded secret values) ---
const ADMIN_API_TOKEN = process.env.ADMIN_API_TOKEN || '';
const MQTT_BRIDGE_URL = process.env.MQTT_BRIDGE_URL || 'http://mqtt-bridge:8081';
const OCPP_CONSUMER_URL = process.env.OCPP_CONSUMER_URL || 'http://ocpp-consumer:8082';
const EMAIL_NOTIFICATIONS_URL = process.env.EMAIL_NOTIFICATIONS_URL || 'http://email-notifications:8084';
// Same shared secret used by the relay at /api/sessions/:id/email-notification in server.ts,
// to call the internal write endpoints of email-notifications (registration/reconciliation).
const INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || '';
const RABBITMQ_MGMT_URL = process.env.RABBITMQ_MGMT_URL || 'http://rabbitmq:15672';
const RABBITMQ_MGMT_USER = process.env.RABBITMQ_MGMT_USER || 'guest';
const RABBITMQ_MGMT_PASS = process.env.RABBITMQ_MGMT_PASS || 'guest';
// Automatic local session, FOR DEVELOPMENT ONLY: disabled by default. Only enabled in
// docker-compose.mqtt-local.yml (never in the configuration that points to the real sandbox).
const ADMIN_LOCAL_AUTO_LOGIN = process.env.ADMIN_LOCAL_AUTO_LOGIN === 'true';
const SESSION_COOKIE_NAME = 'integration_monitor_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

// --- In-memory local sessions: never contain or derive from ADMIN_API_TOKEN. ---
const localSessions = new Map<string, number>(); // sessionId -> expiresAt

function createLocalSession(): string {
  const sessionId = crypto.randomBytes(32).toString('hex');
  localSessions.set(sessionId, Date.now() + SESSION_TTL_MS);
  return sessionId;
}

function isValidLocalSession(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  const expiresAt = localSessions.get(sessionId);
  if (!expiresAt) return false;
  if (expiresAt < Date.now()) {
    localSessions.delete(sessionId);
    return false;
  }
  return true;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

// Defense in depth: even if ADMIN_LOCAL_AUTO_LOGIN is enabled, the session bootstrap
// is ONLY granted if the request comes from a private/loopback network (internal
// Docker or team-local traffic), never from a public address.
function isPrivateNetworkAddress(address: string | undefined): boolean {
  if (!address) return false;
  const addr = address.replace('::ffff:', '');
  if (addr === '::1' || addr === '127.0.0.1') return true;
  if (/^10\./.test(addr)) return true;
  if (/^192\.168\./.test(addr)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return true;
  return false;
}

// --- Access control: all /api/admin/* routes require a VALID admin token
// or a local session previously granted by /api/admin/bootstrap. ---
// There is no "factory default" value: if ADMIN_API_TOKEN is not configured AND there is no
// active local session, the routes remain disabled/protected instead of accepting any request.
export function requireAdminToken(req: Request, res: Response, next: NextFunction) {
  const cookies = parseCookies(req.headers.cookie);
  if (isValidLocalSession(cookies[SESSION_COOKIE_NAME])) {
    next();
    return;
  }

  if (!ADMIN_API_TOKEN) {
    res.status(503).json({ error: 'Integration Monitor disabled: ADMIN_API_TOKEN is not configured' });
    return;
  }
  const provided = req.header('x-admin-token') || (req.query.token as string | undefined);
  if (provided !== ADMIN_API_TOKEN) {
    res.status(401).json({ error: 'Unauthorized: missing valid local session or admin token' });
    return;
  }
  next();
}

function httpGetJson(url: string, timeoutMs = 3000): Promise<any> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let raw = '';
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => {
        try {
          resolve({ ok: true, status: res.statusCode, body: JSON.parse(raw) });
        } catch {
          resolve({ ok: false, status: res.statusCode, body: null });
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, body: null, error: 'timeout' });
    });
    req.on('error', (err) => resolve({ ok: false, status: 0, body: null, error: err.message }));
  });
}

function httpPostJson(url: string, payload: unknown, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(payload || {}));
    const { hostname, port, pathname } = new URL(url);
    const req = http.request(
      {
        hostname,
        port,
        path: pathname,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ ok: (res.statusCode || 500) < 400, status: res.statusCode, body: JSON.parse(raw) });
          } catch {
            resolve({ ok: false, status: res.statusCode, body: null });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, body: null, error: 'timeout' });
    });
    req.on('error', (err) => resolve({ ok: false, status: 0, body: null, error: err.message }));
    req.end(data);
  });
}

// Variant with the internal authentication header, for the write endpoints of
// email-notifications (contact registration / reconciliation / SMTP verification).
function httpPostJsonInternal(url: string, payload: unknown, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(payload || {}));
    const { hostname, port, pathname } = new URL(url);
    const req = http.request(
      {
        hostname,
        port,
        path: pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
          'X-Internal-Token': INTERNAL_SERVICE_TOKEN,
        },
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ ok: (res.statusCode || 500) < 400, status: res.statusCode, body: JSON.parse(raw) });
          } catch {
            resolve({ ok: false, status: res.statusCode, body: null });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, body: null, error: 'timeout' });
    });
    req.on('error', (err) => resolve({ ok: false, status: 0, body: null, error: err.message }));
    req.end(data);
  });
}

async function getAggregatedStatus(pool: Pool) {
  const [mqttBridge, ocppConsumer, emailNotifications, rabbitmq] = await Promise.all([
    httpGetJson(`${MQTT_BRIDGE_URL}/status`),
    httpGetJson(`${OCPP_CONSUMER_URL}/status`),
    httpGetJson(`${EMAIL_NOTIFICATIONS_URL}/status`),
    httpGetJson(`http://${RABBITMQ_MGMT_USER}:${RABBITMQ_MGMT_PASS}@${RABBITMQ_MGMT_URL.replace('http://', '')}/api/overview`),
  ]);

  let mysqlOk = false;
  try {
    await pool.query('SELECT 1');
    mysqlOk = true;
  } catch {
    mysqlOk = false;
  }

  const demoModeAvailable =
    mqttBridge.ok && mqttBridge.body?.mode === 'local' && ocppConsumer.ok && ocppConsumer.body?.demoControlsEnabled === true;

  // Environment shown in the UI: a single source of truth calculated on the server, never assumed
  // by the frontend. 'offline' if we can't even talk to mqtt-bridge.
  let environment: 'offline' | 'ewh_sandbox' | 'local_demo' | 'local_restricted' = 'offline';
  if (mqttBridge.ok) {
    if (mqttBridge.body?.mode === 'sandbox') environment = 'ewh_sandbox';
    else if (mqttBridge.body?.mode === 'local') environment = demoModeAvailable ? 'local_demo' : 'local_restricted';
  }

  return {
    environment,
    mqttBridge: mqttBridge.ok ? mqttBridge.body : { reachable: false },
    ocppConsumer: ocppConsumer.ok ? ocppConsumer.body : { reachable: false },
    // Never includes email addresses: email-notifications only exposes counters/status at /status.
    emailNotifications: emailNotifications.ok ? emailNotifications.body : { reachable: false },
    rabbitmq: { reachable: rabbitmq.ok },
    mysql: { reachable: mysqlOk },
    demoModeAvailable,
  };
}

// Reused by /api/admin/event-mappings/seed-demo: only allows seeding demo mappings
// when the environment is genuinely local (same criteria as the existing OCPP demo controls).
async function checkDemoModeAvailable(): Promise<boolean> {
  const [mqttBridge, ocppConsumer] = await Promise.all([
    httpGetJson(`${MQTT_BRIDGE_URL}/status`),
    httpGetJson(`${OCPP_CONSUMER_URL}/status`),
  ]);
  return Boolean(mqttBridge.ok && mqttBridge.body?.mode === 'local' && ocppConsumer.ok && ocppConsumer.body?.demoControlsEnabled === true);
}

export function registerAdminRoutes(app: Express, pool: Pool) {
  const router = app;

  // Local session bootstrap: does NOT require a token. Only grants a session if ADMIN_LOCAL_AUTO_LOGIN=true
  // (backend flag, never sent to the browser) AND the request comes from a private/loopback network.
  // This is exclusively for local development; in any other case it grants nothing and the rest
  // of the routes keep requiring the admin token as before.
  router.get('/api/admin/bootstrap', (req: Request, res: Response) => {
    if (!ADMIN_LOCAL_AUTO_LOGIN) {
      res.status(403).json({ granted: false, reason: 'ADMIN_LOCAL_AUTO_LOGIN is not enabled in this environment' });
      return;
    }
    const remoteAddress = req.socket.remoteAddress;
    if (!isPrivateNetworkAddress(remoteAddress)) {
      res.status(403).json({ granted: false, reason: 'Origin not recognized as a private/local network' });
      return;
    }

    const sessionId = createLocalSession();
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: SESSION_TTL_MS,
    });
    res.json({ granted: true, expiresInMs: SESSION_TTL_MS });
  });

  router.get('/api/admin/status', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      res.json(await getAggregatedStatus(pool));
    } catch (error) {
      console.error('Error getting aggregated status:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/ocpp-events', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 50, 200);
      const [rows] = await pool.query(
        `SELECT id, session_ocpp_id, connector_number, event_type, transaction_id, event_ts, received_at,
                JSON_UNQUOTE(JSON_EXTRACT(raw_payload, '$.issue')) AS issue_code,
                JSON_EXTRACT(raw_payload, '$.demo_marker') IS NOT NULL AS is_demo
         FROM ocpp_events_log ORDER BY id DESC LIMIT ?`,
        [limit]
      );
      res.json(rows);
    } catch (error) {
      console.error('Error listing ocpp_events_log:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/correlations', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [links] = await pool.query(
        `SELECT l.id, l.trial_session_id, l.transaction_id, l.charger_number, l.link_status,
                l.candidate_count, l.matched_at, l.confirmed_by, l.confirmed_at
         FROM charging_session_links l ORDER BY l.id DESC LIMIT 100`
      );
      const [candidates] = await pool.query(
        `SELECT transaction_id, trial_session_id FROM charging_session_link_candidates`
      );
      res.json({ links, candidates });
    } catch (error) {
      console.error('Error listing correlations:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/correlations/:transactionId/confirm', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { transactionId } = req.params;
      const { confirmedBy, trialSessionId } = req.body;
      if (!confirmedBy || typeof confirmedBy !== 'string' || !confirmedBy.trim()) {
        res.status(400).json({ error: 'confirmedBy is required' });
        return;
      }
      const result = await httpPostJson(`${OCPP_CONSUMER_URL}/admin/confirm-link`, {
        transactionId,
        confirmedBy: confirmedBy.trim(),
        trialSessionId: trialSessionId || undefined,
      });
      if (result.ok) {
        // Reconciliation (Priority 1): if there was a Welcome pending due to 'skipped_no_link', it
        // is re-evaluated now that the correlation has been confirmed. Never creates a new transaction.
        const reconcile = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/reconcile`, { transactionId });
        res.status(200).json({ ...result.body, emailReconciliation: reconcile.ok ? reconcile.body : null });
        return;
      }
      res.status(result.status || 502).json(result.body || { error: result.error || 'Failed to confirm' });
    } catch (error) {
      console.error('Error confirming correlation:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Manual on-demand reconciliation (e.g. after confirming a link outside this same
  // call, or to retry without reconfirming anything). Never creates new OCPP data.
  router.post('/api/admin/email-notifications/reconcile', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { transactionId } = req.body;
      if (!transactionId) {
        res.status(400).json({ error: 'transactionId is required' });
        return;
      }
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/reconcile`, { transactionId });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Failed to reconcile' });
    } catch (error) {
      console.error('Error reconciling email notification:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Verifies the configured SMTP connection WITHOUT sending any email (Priority 3).
  router.post('/api/admin/email-notifications/smtp-verify', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/smtp/verify`, {});
      res.status(result.status || (result.ok ? 200 : 502)).json(result.body || { error: result.error || 'Failed to verify SMTP' });
    } catch (error) {
      console.error('Error verifying SMTP:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Recent email notification activity: ONLY metadata (transaction_id, event type,
  // notification type, send status, timestamp, RAM-cleared indicator). Never addresses.
  router.get('/api/admin/email-notifications/recent', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const result = await httpGetJson(`${EMAIL_NOTIFICATIONS_URL}/internal/notifications/recent`);
      res.json(result.ok ? result.body : { recent: [] });
    } catch (error) {
      console.error('Error listing email-notifications activity:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Email Templates (PHASE 1): persistent CRUD in MySQL. The HTML is always sanitized on the ---
  // server before being saved; already-sanitized HTML coming from the client is never trusted.
  router.get('/api/admin/email-templates', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT id, name, subject, is_demo, created_at, updated_at FROM email_templates ORDER BY updated_at DESC`
      );
      res.json({ templates: rows });
    } catch (error) {
      console.error('Error listing templates:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/email-templates/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(`SELECT * FROM email_templates WHERE id = ?`, [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      res.json({ template: rows[0] });
    } catch (error) {
      console.error('Error getting template:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/email-templates', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, subject, bodyHtml, bodyText } = req.body;
      if (!name?.trim() || !subject?.trim() || typeof bodyHtml !== 'string') {
        res.status(400).json({ error: 'name, subject and bodyHtml are required' });
        return;
      }
      const id = randomUUID();
      const safeHtml = sanitizeTemplateHtml(bodyHtml);
      await pool.query(
        `INSERT INTO email_templates (id, name, subject, body_html, body_text, is_demo) VALUES (?, ?, ?, ?, ?, FALSE)`,
        [id, name.trim(), subject.trim(), safeHtml, bodyText || null]
      );
      res.status(201).json({ id });
    } catch (error) {
      console.error('Error creating template:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/email-templates/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, subject, bodyHtml, bodyText } = req.body;
      if (!name?.trim() || !subject?.trim() || typeof bodyHtml !== 'string') {
        res.status(400).json({ error: 'name, subject and bodyHtml are required' });
        return;
      }
      const safeHtml = sanitizeTemplateHtml(bodyHtml);
      const [result]: any = await pool.query(
        `UPDATE email_templates SET name = ?, subject = ?, body_html = ?, body_text = ? WHERE id = ?`,
        [name.trim(), subject.trim(), safeHtml, bodyText || null, req.params.id]
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error updating template:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/email-templates/:id/duplicate', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(`SELECT * FROM email_templates WHERE id = ?`, [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      const original = rows[0];
      const id = randomUUID();
      await pool.query(
        `INSERT INTO email_templates (id, name, subject, body_html, body_text, is_demo) VALUES (?, ?, ?, ?, ?, FALSE)`,
        [id, `${original.name} (copy)`, original.subject, original.body_html, original.body_text]
      );
      res.status(201).json({ id });
    } catch (error) {
      console.error('Error duplicating template:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.delete('/api/admin/email-templates/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [mappingRows]: any = await pool.query(
        `SELECT id FROM email_event_mappings WHERE template_id = ? LIMIT 1`,
        [req.params.id]
      );
      if (mappingRows.length > 0) {
        res.status(409).json({ error: 'Cannot delete: this template is used by an event mapping. Remove the mapping first.' });
        return;
      }
      const [result]: any = await pool.query(`DELETE FROM email_templates WHERE id = ?`, [req.params.id]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error deleting template:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Preview: reuses the ONE variable renderer (email-notifications), so that
  // the preview matches exactly what would actually be sent. Sends no email.
  router.post('/api/admin/email-templates/preview', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { subject, bodyHtml, variables } = req.body;
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/templates/render`, {
        subject,
        bodyHtml,
        variables: variables || {},
      });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: 'Preview failed' });
    } catch (error) {
      console.error('Error previewing template:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Event Mappings (PHASE 2): OCPP event -> template association. EMPTY by default; activating ---
  // a real mapping is ALWAYS an explicit action from this API (never automatic on deploy).
  router.get('/api/admin/event-mappings', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT m.id, m.event_type, m.issue_code, m.template_id, m.is_active, m.is_demo, m.created_by,
                m.created_at, m.updated_at, t.name AS template_name
         FROM email_event_mappings m JOIN email_templates t ON t.id = m.template_id
         ORDER BY m.event_type, m.issue_code`
      );
      res.json({ mappings: rows });
    } catch (error) {
      console.error('Error listing event mappings:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/event-mappings', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { eventType, issueCode, templateId, isActive, createdBy } = req.body;
      if (!['started', 'stopped', 'issue'].includes(eventType)) {
        res.status(400).json({ error: "eventType must be 'started', 'stopped' or 'issue'" });
        return;
      }
      if (eventType === 'issue' && !issueCode?.trim()) {
        res.status(400).json({ error: "issueCode is required when eventType is 'issue'" });
        return;
      }
      if (!templateId) {
        res.status(400).json({ error: 'templateId is required' });
        return;
      }
      const normalizedCode = eventType === 'issue' ? issueCode.trim() : null;
      const [result]: any = await pool.query(
        `INSERT INTO email_event_mappings (event_type, issue_code, template_id, is_active, is_demo, created_by)
         VALUES (?, ?, ?, ?, FALSE, ?)`,
        [eventType, normalizedCode, templateId, Boolean(isActive), createdBy || null]
      );
      res.status(201).json({ id: result.insertId });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'A mapping for that event type/code already exists' });
        return;
      }
      console.error('Error creating event mapping:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/event-mappings/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { templateId, isActive } = req.body;
      const fields: string[] = [];
      const params: any[] = [];
      if (templateId) {
        fields.push('template_id = ?');
        params.push(templateId);
      }
      if (isActive !== undefined) {
        fields.push('is_active = ?');
        params.push(Boolean(isActive));
      }
      if (fields.length === 0) {
        res.status(400).json({ error: 'Nothing to update' });
        return;
      }
      params.push(req.params.id);
      const [result]: any = await pool.query(`UPDATE email_event_mappings SET ${fields.join(', ')} WHERE id = ?`, params);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Mapping not found' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error updating event mapping:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.delete('/api/admin/event-mappings/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [result]: any = await pool.query(`DELETE FROM email_event_mappings WHERE id = ?`, [req.params.id]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Mapping not found' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error deleting event mapping:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // EXPLICIT seeding of demo mappings (started->Welcome, stopped->Finished), ONLY if the
  // environment is genuinely local (same criteria as the OCPP demo controls). Idempotent.
  router.post('/api/admin/event-mappings/seed-demo', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const available = await checkDemoModeAvailable();
      if (!available) {
        res.status(403).json({ error: 'Only available in LOCAL DEMO mode (mqtt-bridge local + DEMO_CONTROLS_ENABLED)' });
        return;
      }
      const [templates]: any = await pool.query(
        `SELECT id, name FROM email_templates WHERE name IN ('Welcome (demo)', 'Finished (demo)')`
      );
      const welcome = templates.find((t: any) => t.name === 'Welcome (demo)');
      const finished = templates.find((t: any) => t.name === 'Finished (demo)');
      if (!welcome || !finished) {
        res.status(500).json({ error: 'Demo templates not found (migration 006 may not have been applied)' });
        return;
      }
      await pool.query(
        `INSERT INTO email_event_mappings (event_type, issue_code, template_id, is_active, is_demo, created_by)
         VALUES ('started', NULL, ?, TRUE, TRUE, 'seed-demo')
         ON DUPLICATE KEY UPDATE template_id = VALUES(template_id), is_active = TRUE, is_demo = TRUE`,
        [welcome.id]
      );
      await pool.query(
        `INSERT INTO email_event_mappings (event_type, issue_code, template_id, is_active, is_demo, created_by)
         VALUES ('stopped', NULL, ?, TRUE, TRUE, 'seed-demo')
         ON DUPLICATE KEY UPDATE template_id = VALUES(template_id), is_active = TRUE, is_demo = TRUE`,
        [finished.id]
      );
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error seeding demo mappings:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Send Test Email (PHASE 3): no survey, no payment, no OCPP. Reuses email-notifications ---
  // and Nodemailer; respects ALL the same safeguards (dry-run, mode, rate limit, optional allowlist).
  router.post('/api/admin/send-test-email', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { templateId, to, variables } = req.body;
      if (!templateId || !to) {
        res.status(400).json({ error: 'templateId and to are required' });
        return;
      }
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/send-test`, {
        templateId,
        to,
        variables: variables || {},
      });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Failed to send' });
    } catch (error) {
      console.error('Error in manual test send:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/user-events', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT id, transaction_id, connector_session_id, payload, status, created_at, published_at
         FROM user_events_outbox ORDER BY id DESC LIMIT 100`
      );
      res.json(rows);
    } catch (error) {
      console.error('Error listing user_events_outbox:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/user-events/publish-pending', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const result = await httpPostJson(`${OCPP_CONSUMER_URL}/admin/publish-pending`, {});
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Failed to publish' });
    } catch (error) {
      console.error('Error publishing pending user_events:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/demo/simulate', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { connector, eventType, repeat, demoRunId, issueCode } = req.body;
      const result = await httpPostJson(`${OCPP_CONSUMER_URL}/admin/demo/simulate`, {
        connector,
        eventType,
        repeat: Boolean(repeat),
        demoRunId,
        issueCode,
      });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Failed to simulate' });
    } catch (error) {
      console.error('Error simulating demo event:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Cleanup: ONLY rows explicitly marked is_demo=true. Never touches real surveys/transactions.
  router.post('/api/admin/demo/cleanup', requireAdminToken, async (req: Request, res: Response) => {
    try {
      if (req.body?.confirm !== true) {
        res.status(400).json({ error: 'Must be explicitly confirmed with { "confirm": true }' });
        return;
      }

      const [demoTxRows]: any = await pool.query('SELECT transaction_id FROM charging_sessions WHERE is_demo = TRUE');
      const demoTxIds = demoTxRows.map((r: any) => r.transaction_id);

      let deleted = { ocppEvents: 0, links: 0, candidates: 0, outbox: 0, chargingSessions: 0, trialSessions: 0, eventMappings: 0 };

      if (demoTxIds.length > 0) {
        const placeholders = demoTxIds.map(() => '?').join(',');
        const [r1]: any = await pool.query(`DELETE FROM ocpp_events_log WHERE transaction_id IN (${placeholders})`, demoTxIds);
        const [r2]: any = await pool.query(
          `DELETE FROM charging_session_link_candidates WHERE transaction_id IN (${placeholders})`,
          demoTxIds
        );
        const [r3]: any = await pool.query(`DELETE FROM charging_session_links WHERE transaction_id IN (${placeholders})`, demoTxIds);
        const [r4]: any = await pool.query(`DELETE FROM user_events_outbox WHERE transaction_id IN (${placeholders})`, demoTxIds);
        const [r5]: any = await pool.query(`DELETE FROM charging_sessions WHERE transaction_id IN (${placeholders})`, demoTxIds);
        deleted = {
          ocppEvents: r1.affectedRows,
          candidates: r2.affectedRows,
          links: r3.affectedRows,
          outbox: r4.affectedRows,
          chargingSessions: r5.affectedRows,
          trialSessions: 0,
          eventMappings: 0,
        };
      }

      const [r6]: any = await pool.query('DELETE FROM trial_sessions WHERE is_demo = TRUE');
      deleted.trialSessions = r6.affectedRows;

      // Demo mappings (is_demo=TRUE): never deletes real EWH associations.
      const [r7]: any = await pool.query('DELETE FROM email_event_mappings WHERE is_demo = TRUE');
      deleted.eventMappings = r7.affectedRows;

      res.json({ status: 'success', deleted });
    } catch (error) {
      console.error('Error cleaning up demo data:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- SSE: Server-Sent Events with periodic snapshot (see docs/ARCHITECTURE.md: short server-side
  // polling, since MySQL doesn't offer a simple change-streams mechanism without additional
  // infrastructure; SSE is used as the transport to the browser). ---
  router.get('/api/admin/events/stream', requireAdminToken, async (req: Request, res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    while (!closed) {
      try {
        const [status, events, correlations, userEvents, emailNotificationsRecent] = await Promise.all([
          getAggregatedStatus(pool),
          pool.query(
            `SELECT id, session_ocpp_id, connector_number, event_type, transaction_id, event_ts,
                    JSON_UNQUOTE(JSON_EXTRACT(raw_payload, '$.issue')) AS issue_code,
                    JSON_EXTRACT(raw_payload, '$.demo_marker') IS NOT NULL AS is_demo
             FROM ocpp_events_log ORDER BY id DESC LIMIT 50`
          ),
          pool.query(
            `SELECT id, trial_session_id, transaction_id, charger_number, link_status, candidate_count, confirmed_by, confirmed_at
             FROM charging_session_links ORDER BY id DESC LIMIT 50`
          ),
          pool.query(
            `SELECT id, transaction_id, connector_session_id, payload, status, created_at, published_at
             FROM user_events_outbox ORDER BY id DESC LIMIT 50`
          ),
          httpGetJson(`${EMAIL_NOTIFICATIONS_URL}/internal/notifications/recent`),
        ]);

        const snapshot = {
          status,
          ocppEvents: events[0],
          correlations: correlations[0],
          userEvents: userEvents[0],
          emailNotifications: emailNotificationsRecent.ok ? emailNotificationsRecent.body.recent : [],
          timestamp: new Date().toISOString(),
        };

        res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
      } catch (error) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'snapshot_failed' })}\n\n`);
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    res.end();
  });
}
