import http from 'http';
import crypto from 'crypto';
import sanitizeHtml from 'sanitize-html';
import { randomUUID } from 'crypto';
import { Request, Response, NextFunction, Express } from 'express';
import type { Pool } from 'mysql2/promise';

// Saneamiento de plantillas de email (misma librería y criterio que karno-mail-service, adaptado:
// sin soporte de imágenes porque no tenemos un endpoint propio de subida de medios). Nunca permite
// <script>, manejadores on* ni URIs javascript:.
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

// --- Configuración (vía variables de entorno, sin valores secretos hardcodeados) ---
const ADMIN_API_TOKEN = process.env.ADMIN_API_TOKEN || '';
const MQTT_BRIDGE_URL = process.env.MQTT_BRIDGE_URL || 'http://mqtt-bridge:8081';
const OCPP_CONSUMER_URL = process.env.OCPP_CONSUMER_URL || 'http://ocpp-consumer:8082';
const EMAIL_NOTIFICATIONS_URL = process.env.EMAIL_NOTIFICATIONS_URL || 'http://email-notifications:8084';
// Mismo secreto compartido que usa el relay de /api/sessions/:id/email-notification en server.ts,
// para llamar a los endpoints internos de escritura de email-notifications (registro/reconciliación).
const INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || '';
const RABBITMQ_MGMT_URL = process.env.RABBITMQ_MGMT_URL || 'http://rabbitmq:15672';
const RABBITMQ_MGMT_USER = process.env.RABBITMQ_MGMT_USER || 'guest';
const RABBITMQ_MGMT_PASS = process.env.RABBITMQ_MGMT_PASS || 'guest';
// Sesión local automática SOLO para desarrollo: deshabilitada por defecto. Se activa únicamente en
// docker-compose.mqtt-local.yml (nunca en la configuración que apunta al sandbox real).
const ADMIN_LOCAL_AUTO_LOGIN = process.env.ADMIN_LOCAL_AUTO_LOGIN === 'true';
const SESSION_COOKIE_NAME = 'integration_monitor_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

// --- Sesiones locales en memoria: nunca contienen ni derivan de ADMIN_API_TOKEN. ---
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

// Defensa en profundidad: aunque ADMIN_LOCAL_AUTO_LOGIN esté activo, el bootstrap de sesión
// SOLO se concede si la petición llega desde una red privada/loopback (tráfico interno de
// Docker o del propio equipo), nunca desde una dirección pública.
function isPrivateNetworkAddress(address: string | undefined): boolean {
  if (!address) return false;
  const addr = address.replace('::ffff:', '');
  if (addr === '::1' || addr === '127.0.0.1') return true;
  if (/^10\./.test(addr)) return true;
  if (/^192\.168\./.test(addr)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return true;
  return false;
}

// --- Control de acceso: todas las rutas /api/admin/* exigen un token de administrador VÁLIDO
// o una sesión local previamente concedida por /api/admin/bootstrap. ---
// No hay valor por defecto "de fábrica": si ADMIN_API_TOKEN no está configurado Y no hay sesión
// local activa, las rutas quedan deshabilitadas/protegidas en vez de aceptar cualquier petición.
export function requireAdminToken(req: Request, res: Response, next: NextFunction) {
  const cookies = parseCookies(req.headers.cookie);
  if (isValidLocalSession(cookies[SESSION_COOKIE_NAME])) {
    next();
    return;
  }

  if (!ADMIN_API_TOKEN) {
    res.status(503).json({ error: 'Integration Monitor deshabilitado: falta configurar ADMIN_API_TOKEN' });
    return;
  }
  const provided = req.header('x-admin-token') || (req.query.token as string | undefined);
  if (provided !== ADMIN_API_TOKEN) {
    res.status(401).json({ error: 'No autorizado: falta sesión local válida o token de administrador' });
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

// Variante con el header de autenticación interna, para los endpoints de escritura de
// email-notifications (registro de contactos / reconciliación / verificación SMTP).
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

  // Entorno visible en la UI: una única fuente de verdad calculada en el servidor, nunca supuesta
  // por el frontend. 'offline' si ni siquiera se puede hablar con mqtt-bridge.
  let environment: 'offline' | 'ewh_sandbox' | 'local_demo' | 'local_restricted' = 'offline';
  if (mqttBridge.ok) {
    if (mqttBridge.body?.mode === 'sandbox') environment = 'ewh_sandbox';
    else if (mqttBridge.body?.mode === 'local') environment = demoModeAvailable ? 'local_demo' : 'local_restricted';
  }

  return {
    environment,
    mqttBridge: mqttBridge.ok ? mqttBridge.body : { reachable: false },
    ocppConsumer: ocppConsumer.ok ? ocppConsumer.body : { reachable: false },
    // Nunca incluye direcciones de email: email-notifications solo expone contadores/estado en /status.
    emailNotifications: emailNotifications.ok ? emailNotifications.body : { reachable: false },
    rabbitmq: { reachable: rabbitmq.ok },
    mysql: { reachable: mysqlOk },
    demoModeAvailable,
  };
}

// Reutilizado por /api/admin/event-mappings/seed-demo: solo permite sembrar mapeos de demostración
// cuando el entorno es realmente local (mismo criterio que los controles de demo OCPP existentes).
async function checkDemoModeAvailable(): Promise<boolean> {
  const [mqttBridge, ocppConsumer] = await Promise.all([
    httpGetJson(`${MQTT_BRIDGE_URL}/status`),
    httpGetJson(`${OCPP_CONSUMER_URL}/status`),
  ]);
  return Boolean(mqttBridge.ok && mqttBridge.body?.mode === 'local' && ocppConsumer.ok && ocppConsumer.body?.demoControlsEnabled === true);
}

export function registerAdminRoutes(app: Express, pool: Pool) {
  const router = app;

  // Bootstrap de sesión local: NO requiere token. Solo concede sesión si ADMIN_LOCAL_AUTO_LOGIN=true
  // (flag de backend, jamás enviado al navegador) Y la petición llega de una red privada/loopback.
  // Esto es exclusivamente para desarrollo local; en cualquier otro caso no concede nada y el resto
  // de rutas siguen exigiendo el token de administrador como hasta ahora.
  router.get('/api/admin/bootstrap', (req: Request, res: Response) => {
    if (!ADMIN_LOCAL_AUTO_LOGIN) {
      res.status(403).json({ granted: false, reason: 'ADMIN_LOCAL_AUTO_LOGIN no está activo en este entorno' });
      return;
    }
    const remoteAddress = req.socket.remoteAddress;
    if (!isPrivateNetworkAddress(remoteAddress)) {
      res.status(403).json({ granted: false, reason: 'Origen no reconocido como red privada/local' });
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
      console.error('Error obteniendo estado agregado:', error);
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
      console.error('Error listando ocpp_events_log:', error);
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
      console.error('Error listando correlaciones:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/correlations/:transactionId/confirm', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { transactionId } = req.params;
      const { confirmedBy, trialSessionId } = req.body;
      if (!confirmedBy || typeof confirmedBy !== 'string' || !confirmedBy.trim()) {
        res.status(400).json({ error: 'confirmedBy es obligatorio' });
        return;
      }
      const result = await httpPostJson(`${OCPP_CONSUMER_URL}/admin/confirm-link`, {
        transactionId,
        confirmedBy: confirmedBy.trim(),
        trialSessionId: trialSessionId || undefined,
      });
      if (result.ok) {
        // Reconciliación (Prioridad 1): si había un Welcome pendiente por 'skipped_no_link', se
        // reevalúa ahora que la correlación quedó confirmada. Nunca crea una transacción nueva.
        const reconcile = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/reconcile`, { transactionId });
        res.status(200).json({ ...result.body, emailReconciliation: reconcile.ok ? reconcile.body : null });
        return;
      }
      res.status(result.status || 502).json(result.body || { error: result.error || 'Fallo al confirmar' });
    } catch (error) {
      console.error('Error confirmando correlación:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Reconciliación manual bajo demanda (p. ej. tras confirmar un vínculo fuera de esta misma
  // llamada, o para reintentar sin volver a confirmar nada). Nunca crea datos OCPP nuevos.
  router.post('/api/admin/email-notifications/reconcile', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { transactionId } = req.body;
      if (!transactionId) {
        res.status(400).json({ error: 'transactionId es obligatorio' });
        return;
      }
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/reconcile`, { transactionId });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Fallo al reconciliar' });
    } catch (error) {
      console.error('Error reconciliando notificación de email:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Verifica la conexión SMTP configurada SIN enviar ningún correo (Prioridad 3).
  router.post('/api/admin/email-notifications/smtp-verify', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/smtp/verify`, {});
      res.status(result.status || (result.ok ? 200 : 502)).json(result.body || { error: result.error || 'Fallo al verificar SMTP' });
    } catch (error) {
      console.error('Error verificando SMTP:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Actividad reciente de notificaciones por email: SOLO metadatos (transaction_id, tipo de evento,
  // tipo de notificación, estado de envío, timestamp, indicador de limpieza de RAM). Nunca direcciones.
  router.get('/api/admin/email-notifications/recent', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const result = await httpGetJson(`${EMAIL_NOTIFICATIONS_URL}/internal/notifications/recent`);
      res.json(result.ok ? result.body : { recent: [] });
    } catch (error) {
      console.error('Error listando actividad de email-notifications:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Email Templates (FASE 1): CRUD persistente en MySQL. El HTML siempre se sanea en el ---
  // servidor antes de guardarse; nunca se confía en el HTML ya saneado que venga del cliente.
  router.get('/api/admin/email-templates', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT id, name, subject, is_demo, created_at, updated_at FROM email_templates ORDER BY updated_at DESC`
      );
      res.json({ templates: rows });
    } catch (error) {
      console.error('Error listando plantillas:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/email-templates/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(`SELECT * FROM email_templates WHERE id = ?`, [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Plantilla no encontrada' });
        return;
      }
      res.json({ template: rows[0] });
    } catch (error) {
      console.error('Error obteniendo plantilla:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/email-templates', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, subject, bodyHtml, bodyText } = req.body;
      if (!name?.trim() || !subject?.trim() || typeof bodyHtml !== 'string') {
        res.status(400).json({ error: 'name, subject y bodyHtml son obligatorios' });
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
      console.error('Error creando plantilla:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/email-templates/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, subject, bodyHtml, bodyText } = req.body;
      if (!name?.trim() || !subject?.trim() || typeof bodyHtml !== 'string') {
        res.status(400).json({ error: 'name, subject y bodyHtml son obligatorios' });
        return;
      }
      const safeHtml = sanitizeTemplateHtml(bodyHtml);
      const [result]: any = await pool.query(
        `UPDATE email_templates SET name = ?, subject = ?, body_html = ?, body_text = ? WHERE id = ?`,
        [name.trim(), subject.trim(), safeHtml, bodyText || null, req.params.id]
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Plantilla no encontrada' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error actualizando plantilla:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/email-templates/:id/duplicate', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(`SELECT * FROM email_templates WHERE id = ?`, [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Plantilla no encontrada' });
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
      console.error('Error duplicando plantilla:', error);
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
        res.status(409).json({ error: 'No se puede eliminar: la plantilla está en uso por una asociación de eventos. Elimina primero la asociación.' });
        return;
      }
      const [result]: any = await pool.query(`DELETE FROM email_templates WHERE id = ?`, [req.params.id]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Plantilla no encontrada' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error eliminando plantilla:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Previsualización: reutiliza el ÚNICO renderizador de variables (email-notifications), para que
  // la vista previa coincida exactamente con lo que se enviaría de verdad. No envía ningún correo.
  router.post('/api/admin/email-templates/preview', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { subject, bodyHtml, variables } = req.body;
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/templates/render`, {
        subject,
        bodyHtml,
        variables: variables || {},
      });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: 'Fallo al previsualizar' });
    } catch (error) {
      console.error('Error previsualizando plantilla:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Event Mappings (FASE 2): asociación evento OCPP -> plantilla. VACÍA por defecto; activar ---
  // un mapeo real es SIEMPRE una acción explícita desde esta API (nunca automática al desplegar).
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
      console.error('Error listando event mappings:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/event-mappings', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { eventType, issueCode, templateId, isActive, createdBy } = req.body;
      if (!['started', 'stopped', 'issue'].includes(eventType)) {
        res.status(400).json({ error: "eventType debe ser 'started', 'stopped' o 'issue'" });
        return;
      }
      if (eventType === 'issue' && !issueCode?.trim()) {
        res.status(400).json({ error: "issueCode es obligatorio cuando eventType es 'issue'" });
        return;
      }
      if (!templateId) {
        res.status(400).json({ error: 'templateId es obligatorio' });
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
        res.status(409).json({ error: 'Ya existe una asociación para ese tipo de evento / código' });
        return;
      }
      console.error('Error creando event mapping:', error);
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
        res.status(400).json({ error: 'Nada que actualizar' });
        return;
      }
      params.push(req.params.id);
      const [result]: any = await pool.query(`UPDATE email_event_mappings SET ${fields.join(', ')} WHERE id = ?`, params);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Asociación no encontrada' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error actualizando event mapping:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.delete('/api/admin/event-mappings/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [result]: any = await pool.query(`DELETE FROM email_event_mappings WHERE id = ?`, [req.params.id]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Asociación no encontrada' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error eliminando event mapping:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Siembra EXPLÍCITA de mapeos de demostración (started->Welcome, stopped->Finished), SOLO si el
  // entorno es realmente local (mismo criterio que los controles de demo OCPP). Idempotente.
  router.post('/api/admin/event-mappings/seed-demo', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const available = await checkDemoModeAvailable();
      if (!available) {
        res.status(403).json({ error: 'Solo disponible en LOCAL DEMO (mqtt-bridge local + DEMO_CONTROLS_ENABLED)' });
        return;
      }
      const [templates]: any = await pool.query(
        `SELECT id, name FROM email_templates WHERE name IN ('Welcome (demo)', 'Finished (demo)')`
      );
      const welcome = templates.find((t: any) => t.name === 'Welcome (demo)');
      const finished = templates.find((t: any) => t.name === 'Finished (demo)');
      if (!welcome || !finished) {
        res.status(500).json({ error: 'Plantillas de demo no encontradas (faltó aplicar la migración 006)' });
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
      console.error('Error sembrando mapeos de demo:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Send Test Email (FASE 3): sin encuesta, sin pago, sin OCPP. Reutiliza email-notifications ---
  // y Nodemailer; respeta TODAS las mismas salvaguardas (dry-run, modo, rate limit, allowlist opcional).
  router.post('/api/admin/send-test-email', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { templateId, to, variables } = req.body;
      if (!templateId || !to) {
        res.status(400).json({ error: 'templateId y to son obligatorios' });
        return;
      }
      const result = await httpPostJsonInternal(`${EMAIL_NOTIFICATIONS_URL}/internal/send-test`, {
        templateId,
        to,
        variables: variables || {},
      });
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Fallo al enviar' });
    } catch (error) {
      console.error('Error en envío manual de prueba:', error);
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
      console.error('Error listando user_events_outbox:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/user-events/publish-pending', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const result = await httpPostJson(`${OCPP_CONSUMER_URL}/admin/publish-pending`, {});
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Fallo al publicar' });
    } catch (error) {
      console.error('Error publicando user_events pendientes:', error);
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
      res.status(result.ok ? 200 : result.status || 502).json(result.body || { error: result.error || 'Fallo al simular' });
    } catch (error) {
      console.error('Error simulando evento de demo:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Limpieza: SOLO filas marcadas explícitamente is_demo=true. Nunca toca encuestas/transacciones reales.
  router.post('/api/admin/demo/cleanup', requireAdminToken, async (req: Request, res: Response) => {
    try {
      if (req.body?.confirm !== true) {
        res.status(400).json({ error: 'Debe confirmarse explícitamente con { "confirm": true }' });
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

      // Mapeos de demostración (is_demo=TRUE): nunca borra asociaciones reales de EWH.
      const [r7]: any = await pool.query('DELETE FROM email_event_mappings WHERE is_demo = TRUE');
      deleted.eventMappings = r7.affectedRows;

      res.json({ status: 'success', deleted });
    } catch (error) {
      console.error('Error limpiando datos de demo:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- SSE: Server-Sent Events con snapshot periódico (ver docs/ARCHITECTURE.md: polling corto del
  // lado del servidor, ya que MySQL no ofrece un mecanismo simple de change-streams sin infraestructura
  // adicional; SSE se usa como transporte hacia el navegador). ---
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
