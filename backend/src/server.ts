import express, { Request, Response } from 'express';
import cors from 'cors';
import mysql from 'mysql2/promise';
import { v4 as uuidv4 } from 'uuid';
import http from 'http';
import { registerAdminRoutes, bootstrapAdminUserIfNeeded, requireAdminToken } from './adminRoutes';
import { registerChargerRoutes } from './chargerRoutes';
import { readSecret } from './secrets';

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

// --- Email notification relay (optional, never persisted here) ---
const EMAIL_NOTIFICATIONS_URL = process.env.EMAIL_NOTIFICATIONS_URL || 'http://email-notifications:8084';
const INTERNAL_SERVICE_TOKEN = readSecret(process.env.INTERNAL_SERVICE_TOKEN, process.env.INTERNAL_SERVICE_TOKEN_FILE);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Anti-abuse rate limiting for the public contact registration endpoint (security PRIORITY):
// allowing dynamic recipients must NOT allow this app to be used as a public SMTP relay. Independent
// per-IP and global limits, in memory (no new dependencies).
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
  password: readSecret(process.env.DB_PASSWORD, process.env.DB_PASSWORD_FILE) || 'kevin',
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
      qrScannedAt,
      chargerNumber,
      site
    } = req.body;

    if (!durationRange || !['nein', '12h', '24h'].includes(durationRange)) {
      return res.status(400).json({ error: 'Invalid durationRange' });
    }

    // chargerNumber/site are OPTIONAL and, when provided by the frontend (already resolved via the
    // legacy /qr/charger-N route or the public /api/chargers/public/:hash lookup), are stored
    // immediately — i.e. correlation candidacy no longer depends on the simulated /payment step
    // reaching this session (production: "real payment occurs outside our application", Jorit
    // 2026-12-09). /payment below still works exactly as before for the local demo flow.
    const num = chargerNumber != null ? parseInt(chargerNumber, 10) : null;
    const siteCode = typeof site === 'string' && site.trim() ? site.trim().toLowerCase() : 'plb';

    // survey_submitted_at is the REAL time the survey was submitted (set by the server, not by the
    // client): it's the value that must be used as `ts` when building the user_events packet. qr_scanned_at
    // is informational only (the moment the QR was scanned, earlier than and distinct from survey submission).
    await pool.query(
      `INSERT INTO trial_sessions
      (session_id, charge_point_id, charger_number, site, experimental_group, identity_type, user_preference, message_shown, duration_range, qr_scanned_at, survey_submitted_at, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), NOW())`,
      [sessionId, chargePointId, Number.isInteger(num) ? num : null, siteCode, experimentalGroup, identityType || null, userPreference, messageShown, durationRange, qrScannedAt ? new Date(qrScannedAt) : null]
    );

    console.log(` Decision recorded for session ${sessionId}:`, { durationRange, identityType, userPreference, chargerNumber: num, site: siteCode });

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
    const { chargePointId, qrScannedAt, chargerNumber, site } = req.body;
    const sessionId = uuidv4();

    const chargerMatch = (chargePointId || '').match(/^charger-(\d+)$/);
    const legacyChargerNumber = chargerMatch ? parseInt(chargerMatch[1], 10) : null;
    const explicitChargerNumber = chargerNumber != null ? parseInt(chargerNumber, 10) : null;
    const resolvedChargerNumber = Number.isInteger(explicitChargerNumber) ? explicitChargerNumber : legacyChargerNumber;
    const siteCode = typeof site === 'string' && site.trim() ? site.trim().toLowerCase() : 'plb';

    // Same as in /decision: survey_submitted_at is the real (server-side) time of survey submission/skip,
    // and charger_number/site are stored immediately rather than waiting for the simulated /payment step.
    await pool.query(
      `INSERT INTO trial_sessions
      (session_id, charge_point_id, charger_number, site, experimental_group, identity_type, user_preference, message_shown, duration_range, qr_scanned_at, survey_submitted_at, created_at, completed_at)
      VALUES (?, ?, ?, ?, 'skipped', 'skipped', 'skipped', NULL, 'skipped', ?, NOW(), NOW(), NOW())`,
      [sessionId, chargePointId || 'charger-1', resolvedChargerNumber, siteCode, qrScannedAt ? new Date(qrScannedAt) : null]
    );

    console.log(` Direct payment session created: ${sessionId}`, { chargerNumber: resolvedChargerNumber, site: siteCode });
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
      // Previously limited to 1-4 (the 4 fixed connectors of the demo sandbox). Charger Management
      // (2026-11-26) allows registering additional chargers/connectors from the admin panel;
      // the upper limit is just a sanity bound, not a real domain restriction.
      if (Number.isInteger(num) && num >= 1 && num <= 999) {
        await pool.query(
          `UPDATE trial_sessions SET charger_number = ? WHERE session_id = ?`,
          [num, sessionId]
        );
        console.log(` Charger number ${num} saved for session ${sessionId}`);
      }
    }

    // IMPORTANT: this payment is SIMULATED (no real payment gateway integrated). It's explicitly marked
    // payment_mode='simulated' and the correlation window with OCPP events is enabled (Phase 3),
    // without this implying a real payment confirmation.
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

app.get('/api/sessions', requireAdminToken, async (req: Request, res: Response) => {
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

app.delete('/api/sessions', requireAdminToken, async (req: Request, res: Response) => {
  try {
    const [result] = await pool.query('DELETE FROM trial_sessions') as any;
    console.log(`🗑 Deleted ${result.affectedRows} sessions`);
    res.json({ status: 'success', deleted: result.affectedRows });
  } catch (error) {
    console.error('Error deleting sessions:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// OPTIONAL email capture for charging session notifications (meeting 2026-11-23).
// IMPORTANT: this handler must NEVER log req.body (it contains an email address). The
// backend does not persist the email anywhere: it only relays it to the decoupled
// email-notifications service (RAM only), authenticated with an internal network secret.
app.post('/api/sessions/:sessionId/email-notification', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;
    const { email, consent } = req.body;

    if (consent !== true || !email) {
      // The driver didn't want notifications or didn't provide an email: valid flow, not an error.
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
    // `error` is the network/peer exception: it never contains the email (not referenced here).
    console.error('Error registering email notification contact');
    res.status(500).json({ error: 'Internal server error' });
  }
});

registerAdminRoutes(app, pool);
registerChargerRoutes(app, pool);
bootstrapAdminUserIfNeeded(pool);

// --- Charger Management (Eduardo/Jorit request, 26/11/2026): public resolution of /bluebird/:hash ---
// PUBLIC route (no authentication): the flow opened from a QR code must never require an admin
// session. Only exposes what is strictly necessary to continue the survey/payment flow (never
// credentials, never other chargers' data).
app.get('/api/chargers/public/:hash', async (req: Request, res: Response) => {
  try {
    const { hash } = req.params;
    const [rows]: any = await pool.query(
      `SELECT c.id, c.name, c.is_active, c.archived_at, h.name AS hotel_name, h.site_code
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
      // Active charger, but still a draft (no connector assigned yet, e.g. OCPP mapping pending).
      // Distinct reason from 'inactive' so the frontend can show accurate guidance instead of
      // implying the charger was deliberately switched off.
      res.status(404).json({ error: 'no_connectors' });
      return;
    }
    res.json({
      chargerName: charger.name,
      hotelName: charger.hotel_name,
      site: charger.site_code,
      connectors: connectorRows.map((r: any) => ({ connectorNumber: r.connector_number, label: r.label })),
    });
  } catch (error) {
    console.error('Error resolving public charger:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Backend on http://localhost:${PORT}`);
});
