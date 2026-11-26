import express, { Request, Response } from 'express';
import cors from 'cors';
import mysql from 'mysql2/promise';
import { v4 as uuidv4 } from 'uuid';
import http from 'http';
import { registerAdminRoutes } from './adminRoutes';
import { registerChargerRoutes } from './chargerRoutes';

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

// --- Relay de notificaciones por email (opcional, nunca persistido aquí) ---
const EMAIL_NOTIFICATIONS_URL = process.env.EMAIL_NOTIFICATIONS_URL || 'http://email-notifications:8084';
const INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN || '';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Rate limiting anti-abuso para el endpoint público de registro de contacto (PRIORIDAD seguridad):
// permitir destinatarios dinámicos NO debe permitir usar esta app como relay SMTP público. Límite
// por IP y límite global independientes, en memoria (sin dependencias nuevas).
const EMAIL_REGISTRATION_WINDOW_MS = 60 * 1000;
const MAX_EMAIL_REGISTRATIONS_PER_IP_PER_MINUTE = Number(process.env.MAX_EMAIL_REGISTRATIONS_PER_IP_PER_MINUTE || 5);
const MAX_EMAIL_REGISTRATIONS_GLOBAL_PER_MINUTE = Number(process.env.MAX_EMAIL_REGISTRATIONS_GLOBAL_PER_MINUTE || 30);
const registrationTimestampsByIp = new Map<string, number[]>();
const globalRegistrationTimestamps: number[] = [];

function withinEmailRegistrationRateLimit(ip: string): boolean {
  const now = Date.now();

  while (globalRegistrationTimestamps.length > 0 && now - globalRegistrationTimestamps[0] > EMAIL_REGISTRATION_WINDOW_MS) {
    globalRegistrationTimestamps.shift();
  }
  if (globalRegistrationTimestamps.length >= MAX_EMAIL_REGISTRATIONS_GLOBAL_PER_MINUTE) return false;

  const perIp = registrationTimestampsByIp.get(ip) || [];
  while (perIp.length > 0 && now - perIp[0] > EMAIL_REGISTRATION_WINDOW_MS) {
    perIp.shift();
  }
  if (perIp.length >= MAX_EMAIL_REGISTRATIONS_PER_IP_PER_MINUTE) return false;

  perIp.push(now);
  registrationTimestampsByIp.set(ip, perIp);
  globalRegistrationTimestamps.push(now);
  return true;
}

function postInternalJson(
  url: string,
  payload: unknown,
  headers: Record<string, string>,
  timeoutMs = 5000
): Promise<{ ok: boolean; status?: number; body: any }> {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(payload || {}));
    const { hostname, port, pathname } = new URL(url);
    const req = http.request(
      {
        hostname,
        port,
        path: pathname,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, ...headers },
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
      resolve({ ok: false, body: null });
    });
    req.on('error', () => resolve({ ok: false, body: null }));
    req.end(data);
  });
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'kevin',
  database: process.env.DB_NAME || 'ev_trial_demo',
  waitForConnections: true,
  connectionLimit: 10,
});

app.post('/api/sessions/create', async (req: Request, res: Response) => {
  try {
    const { chargePointId, identity_type } = req.body;

    console.log(' Received request body:', req.body);  
    console.log(' chargePointId:', chargePointId);      

    if (!chargePointId) {
      console.log('❌ chargePointId is missing!');         
      return res.status(400).json({ error: 'chargePointId is required' });
    }

    // Validate charger format (charger-1 to charger-4)
    const chargerMatch = chargePointId.match(/^charger-(\d+)$/);
    if (chargerMatch) {
      const num = parseInt(chargerMatch[1], 10);
      if (num < 1 || num > 4) {
        return res.status(400).json({ error: 'charger number must be between 1 and 4' });
      }
    }

    const sessionId = uuidv4();
    const groups = ['control', 'green_assigned', 'tech_assigned'];
    const randomGroup = groups[Math.floor(Math.random() * groups.length)];

    let nextScreen, messageShown = null;

    // [NEW] Randomization logic: assign based on experimental group, regardless of identity_type
    // The identity_type is stored for future analysis but doesn't directly determine the group assignment
    if (randomGroup === 'control') {
      nextScreen = 'tailoring_question';
    } else if (randomGroup === 'green_assigned') {
      nextScreen = 'promotion_message';
      messageShown = 'promotion';
    } else {
      nextScreen = 'prevention_message';
      messageShown = 'prevention';
    }

    console.log(' Session created:', { sessionId, randomGroup, nextScreen, identity_type });

    res.json({
      sessionId,
      experimentalGroup: randomGroup,
      nextScreen,
      messageShown,
      chargePointId,
      identity_type // [NEW] Echo back identity type for client-side storage
    });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/:sessionId/preference', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { userPreference } = req.body;

    if (!userPreference || !['promotion', 'prevention'].includes(userPreference)) {
      return res.status(400).json({ error: 'Invalid userPreference' });
    }

    res.json({ status: 'success', messageToShow: userPreference });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/:sessionId/decision', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const {
      durationRange,
      experimentalGroup,
      userPreference,
      identityType,
      messageShown,
      chargePointId,
      qrScannedAt
    } = req.body;

    if (!durationRange || !['nein', '12h', '24h'].includes(durationRange)) {
      return res.status(400).json({ error: 'Invalid durationRange' });
    }

    // survey_submitted_at es el momento REAL de envío de la encuesta (fijado por el servidor, no por el
    // cliente): es el valor que debe usarse como `ts` al construir el paquete user_events. qr_scanned_at
    // es solo informativo (momento del escaneo del QR, anterior y distinto al envío de la encuesta).
    await pool.query(
      `INSERT INTO trial_sessions
      (session_id, charge_point_id, experimental_group, identity_type, user_preference, message_shown, duration_range, qr_scanned_at, survey_submitted_at, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), NOW())`,
      [sessionId, chargePointId, experimentalGroup, identityType || null, userPreference, messageShown, durationRange, qrScannedAt ? new Date(qrScannedAt) : null]
    );

    console.log(` Decision recorded for session ${sessionId}:`, { durationRange, identityType, userPreference });

    res.json({ status: 'success' });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


app.post('/api/sessions/:sessionId/soc-battery', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { soc, batteryCapacity } = req.body;

    if (soc == null || batteryCapacity == null) {
      return res.status(400).json({ error: 'soc and batteryCapacity are required' });
    }

    await pool.query(
      `UPDATE trial_sessions SET soc = ?, battery_capacity = ? WHERE session_id = ?`,
      [soc, batteryCapacity, sessionId]
    );

    console.log(` SOC/Battery saved for session ${sessionId}:`, { soc, batteryCapacity });
    res.json({ status: 'success' });
  } catch (error) {
    console.error('Error saving SOC/battery:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/direct-payment', async (req: Request, res: Response) => {
  try {
    const { chargePointId, qrScannedAt } = req.body;
    const sessionId = uuidv4();

    const chargerMatch = (chargePointId || '').match(/^charger-(\d+)$/);
    const chargerNumber = chargerMatch ? parseInt(chargerMatch[1], 10) : null;

    // Igual que en /decision: survey_submitted_at es el momento real (servidor) de envío/skip de la encuesta.
    await pool.query(
      `INSERT INTO trial_sessions
      (session_id, charge_point_id, charger_number, experimental_group, identity_type, user_preference, message_shown, duration_range, qr_scanned_at, survey_submitted_at, created_at, completed_at)
      VALUES (?, ?, ?, 'skipped', 'skipped', 'skipped', NULL, 'skipped', ?, NOW(), NOW(), NOW())`,
      [sessionId, chargePointId || 'charger-1', chargerNumber, qrScannedAt ? new Date(qrScannedAt) : null]
    );

    console.log(` Direct payment session created: ${sessionId}`);
    res.json({ sessionId });
  } catch (error) {
    console.error('Error creating direct payment session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/sessions/:sessionId/payment', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { paymentMethod, status } = req.body;

    if (!paymentMethod || !status) {
      return res.status(400).json({ error: 'paymentMethod and status are required' });
    }

    const { chargerNumber } = req.body;
    if (chargerNumber != null) {
      const num = parseInt(chargerNumber, 10);
      // Antes limitado a 1-4 (los 4 conectores fijos del sandbox de demo). Charger Management
      // (26/11/2026) permite registrar cargadores/conectores adicionales desde el panel admin;
      // el límite superior es solo una cota de cordura, no una restricción real del dominio.
      if (Number.isInteger(num) && num >= 1 && num <= 999) {
        await pool.query(
          `UPDATE trial_sessions SET charger_number = ? WHERE session_id = ?`,
          [num, sessionId]
        );
        console.log(` Charger number ${num} saved for session ${sessionId}`);
      }
    }

    // IMPORTANTE: este pago es SIMULADO (no hay pasarela real integrada). Se marca explícitamente
    // payment_mode='simulated' y se habilita la ventana de correlación con eventos OCPP (Fase 3),
    // sin que esto implique una confirmación real de pago.
    await pool.query(
      `UPDATE trial_sessions
       SET payment_confirmed_at = NOW(), payment_mode = 'simulated', charge_link_status = 'awaiting_charge_start'
       WHERE session_id = ?`,
      [sessionId]
    );

    res.json({ 
      status: 'success',
      paymentStatus: 'completed',
      paymentMode: 'simulated',
      sessionId,
      paymentMethod,
      timestamp: new Date()
    });
  } catch (error) {
    console.error('Error processing payment:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/sessions', async (req: Request, res: Response) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM trial_sessions ORDER BY created_at DESC LIMIT 100'
    );
    res.json(rows);
  } catch (error) {
    console.error('Error fetching sessions:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/sessions', async (req: Request, res: Response) => {
  try {
    const [result] = await pool.query('DELETE FROM trial_sessions') as any;
    console.log(`🗑 Deleted ${result.affectedRows} sessions`);
    res.json({ status: 'success', deleted: result.affectedRows });
  } catch (error) {
    console.error('Error deleting sessions:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Captura OPCIONAL de email para notificaciones de la sesión de carga (reunión 23/11/2026).
// IMPORTANTE: este handler NUNCA debe loguear req.body (contiene una dirección de email). El
// backend no persiste el email en ningún sitio: solo lo reenvía al servicio desacoplado
// email-notifications (RAM exclusivamente), autenticado con un secreto de red interna.
app.post('/api/sessions/:sessionId/email-notification', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { email, consent } = req.body;

    if (consent !== true || !email) {
      // El conductor no quiso notificaciones o no proporcionó email: flujo válido, no es un error.
      res.json({ status: 'skipped' });
      return;
    }
    if (typeof email !== 'string' || email.length > 254 || !EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Invalid email format' });
      return;
    }
    if (!withinEmailRegistrationRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many requests, please try again shortly' });
      return;
    }
    if (!INTERNAL_SERVICE_TOKEN) {
      res.status(503).json({ error: 'Email notification service not configured' });
      return;
    }

    const result = await postInternalJson(
      `${EMAIL_NOTIFICATIONS_URL}/internal/contacts`,
      { trialSessionId: sessionId, email, consent: true },
      { 'X-Internal-Token': INTERNAL_SERVICE_TOKEN }
    );

    res.json({ status: result.ok ? 'success' : 'unavailable' });
  } catch (error) {
    // `error` es la excepción de red/par:nunca contiene el email (no se referencia aquí).
    console.error('Error registering email notification contact');
    res.status(500).json({ error: 'Internal server error' });
  }
});

registerAdminRoutes(app, pool);
registerChargerRoutes(app, pool);

// --- Charger Management (petición Eduardo/Jorit 26/11/2026): resolución pública de /bluebird/:hash ---
// Ruta PÚBLICA (sin autenticación): el flujo abierto desde un QR nunca debe requerir sesión de
// administrador. Solo expone lo estrictamente necesario para continuar el flujo de encuesta/pago
// (nunca credenciales, nunca datos de otros cargadores).
app.get('/api/chargers/public/:hash', async (req: Request, res: Response) => {
  try {
    const { hash } = req.params;
    const [rows]: any = await pool.query(
      `SELECT c.id, c.name, c.is_active, c.archived_at, h.name AS hotel_name
       FROM chargers c JOIN hotels h ON h.id = c.hotel_id
       WHERE c.public_hash = ?`,
      [hash]
    );
    if (rows.length === 0 || rows[0].archived_at) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const charger = rows[0];
    if (!charger.is_active) {
      res.status(404).json({ error: 'inactive' });
      return;
    }
    const [connectorRows]: any = await pool.query(
      `SELECT connector_number, label FROM charger_connectors WHERE charger_id = ? AND is_active = TRUE ORDER BY connector_number ASC`,
      [charger.id]
    );
    if (connectorRows.length === 0) {
      // Cargador activo pero sin ningún conector activo configurado: mismo mensaje que "inactivo"
      // de cara al conductor (nada que ofrecer), sin revelar detalles internos de configuración.
      res.status(404).json({ error: 'inactive' });
      return;
    }
    res.json({
      chargerName: charger.name,
      hotelName: charger.hotel_name,
      connectors: connectorRows.map((r: any) => ({ connectorNumber: r.connector_number, label: r.label })),
    });
  } catch (error) {
    console.error('Error resolviendo cargador público:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Backend on http://localhost:${PORT}`);
});
