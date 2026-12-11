// Charger Management (Eduardo/Jorit request, 26-27/11/2026): dynamic hotel/charger/connector
// administration with persistent public QR identifiers. Jorit can add hotels and chargers from the
// admin panel without touching code or rebuilding Docker.
//
// IMPORTANT: a "charger" (with its own public hash) is NOT the same thing as an "OCPP connector"
// (connector_number). The current EWH sandbox only emits events for connector_number 1-4 (see
// mqtt-bridge/src/validator.js: CONNECTOR_SESSION_ID_REGEX = /^plb_cs_c([1-4])_session$/) — this is
// a constraint of EWH's real sandbox, not of this code, and is never worked around here. Charger
// Management is an organisational/QR layer ON TOP OF the same connector_number already used by
// charging_sessions/ocpp_events_log/trial_sessions: no existing table or correlation logic is
// modified by this file.
//
// Three DISTINCT identifiers, kept deliberately separate (finding 26/11/2026):
// 1. `chargers.public_hash` (e.g. "vbm403rxu3"): the PUBLIC QR identifier, generated here,
//    random. Only used to resolve /bluebird/:hash to the right charger. It travels as far as
//    `trial_sessions.charge_point_id` as a session-origin LABEL (audit/history), but OCPP
//    correlation never reads it or needs it.
// 2. `chargers.ocpp_charge_point_label`: a FREE, documentational field. The MQTT contract confirmed
//    by Jorit (docs/CONTRACTS.md) does not include any charge-point identifier in the payload, so
//    this field is never validated or matched against anything coming from MQTT. Useful as a human
//    note until EWH confirms a real technical identifier.
// 3. `charger_connectors.connector_number`: the ONLY identifier that participates in real
//    correlation (= the same value as `trial_sessions.charger_number`/`charging_sessions.connector_number`
//    as always). That's why `assertNoActiveConnectorCollision` (below) prevents two different ACTIVE
//    chargers from sharing the same number: it would be indistinguishable to
//    `ocpp-consumer/src/correlation.js`, which knows neither the hash nor the OCPP label.
//
// Finding 27/11/2026 (Eduardo's demo with "Hotel Inetum"): the "+ New charger" form used to require
// at least one connector, defaulting to connector number 1 — which immediately collided with the
// already-active demo charger C1. Chargers can now be created with ZERO connectors ("draft" /
// "OCPP pending" state): they get a working public hash/QR code immediately, but cannot receive any
// real OCPP correlation, email notification or user_event until an administrator explicitly assigns
// a connector number (at which point the same collision guard applies, exactly as before).
import crypto from 'crypto';
import { randomUUID } from 'crypto';
import QRCode from 'qrcode';
import { Request, Response, Express } from 'express';
import type { Pool } from 'mysql2/promise';
import { requireAdminToken } from './adminRoutes';

const DEFAULT_PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');
const PUBLIC_BASE_URL_SETTING_KEY = 'public_base_url';

// Single source of truth for the public base URL used to build every QR code / "Copy URL" value.
// Reads the admin-configurable value from MySQL (app_settings) so changes take effect immediately,
// without rebuilding or restarting Docker. Falls back to the PUBLIC_BASE_URL environment variable
// only if the settings table has no row yet (should not normally happen after migration 009 runs).
async function getPublicBaseUrl(pool: Pool): Promise<string> {
  const [rows]: any = await pool.query('SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1', [
    PUBLIC_BASE_URL_SETTING_KEY,
  ]);
  if (rows.length > 0 && rows[0].setting_value) {
    return String(rows[0].setting_value).replace(/\/+$/, '');
  }
  return DEFAULT_PUBLIC_BASE_URL;
}

// Validates an admin-submitted public base URL before it is persisted. Deliberately strict: this
// value is later concatenated into every QR code and "Copy URL" link, so it must never allow script
// injection, open-redirect tricks (embedded credentials, unexpected schemes) or garbage input.
function validatePublicBaseUrl(input: unknown): { ok: true; normalized: string } | { ok: false; error: string } {
  if (typeof input !== 'string' || !input.trim()) {
    return { ok: false, error: 'Public Base URL is required.' };
  }
  const trimmed = input.trim();
  if (trimmed.length > 500) {
    return { ok: false, error: 'Public Base URL is too long (max 500 characters).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL. Example: https://laden.energiewendeinfrastruktur.de or http://localhost:5173' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'The URL must not contain a username or password.' };
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'The URL must include a valid hostname.' };
  }
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    return { ok: false, error: 'The Public Base URL must not include a path, query string or fragment — only scheme + host (+ optional port).' };
  }
  // Normalized form: scheme + host(+port), no trailing slash. This exact string is what gets
  // prefixed to "/bluebird/:hash" everywhere (QR image content and the "Copy URL" field).
  const normalized = `${parsed.protocol}//${parsed.host}`;
  return { ok: true, normalized };
}

const HASH_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
// Manually entered identifiers: URL-safe, 6-32 chars (column is VARCHAR(32)), compatible with /bluebird/:hash.
const PUBLIC_HASH_REGEX = /^[a-z0-9][a-z0-9-]{4,30}[a-z0-9]$/;
const HASH_LENGTH = 10;

// Cryptographically secure generation (crypto.randomBytes), not deterministic, not derived from
// any charger data. The resulting identifier is NOT a password and does not replace any
// administrative access control — it only publicly identifies which charger to open.
function randomHash(length = HASH_LENGTH): string {
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += HASH_ALPHABET[bytes[i] % HASH_ALPHABET.length];
  }
  return result;
}

async function generateUniqueHash(pool: Pool): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = randomHash();
    const [rows]: any = await pool.query('SELECT 1 FROM chargers WHERE public_hash = ? LIMIT 1', [candidate]);
    if (rows.length === 0) return candidate;
  }
  // Astronomically unlikely (36^10 combinations): if this ever happens, something is misconfigured.
  throw new Error('Could not generate a unique identifier after several attempts');
}

async function publicUrlFor(pool: Pool, hash: string): Promise<string> {
  const base = await getPublicBaseUrl(pool);
  return `${base}/bluebird/${hash}`;
}

// --- OCPP correlation safeguard (finding 26/11/2026, see docs/PENDING_DECISIONS.md #12) ---
// The MQTT contract confirmed by Jorit (docs/CONTRACTS.md) only exposes, per event, a global
// connector number (`id: "plb_cs_c<1-4>_session"`) — no charge-point/station identifier accompanies
// the event. `ocpp-consumer/src/correlation.js` (attemptCorrelation) looks for candidates ONLY by
// `trial_sessions.charger_number = connectorNumber`, with no other criterion: it has no way to know
// "which physical charger" an event came from beyond the connector number. Therefore, two different
// ACTIVE chargers reusing the same connector_number would be indistinguishable for real correlation
// (real risk of mixing up surveys/emails between different chargers). This function blocks that
// unsafe configuration at the moment a charger is created/edited/activated — it does NOT block
// creating a charger with no connectors at all (a "draft"), since a charger with zero connectors
// can never be matched by any real OCPP event in the first place.
// Connector numbers are only unique WITHIN a site (Jorit, 2026-12-09 meeting): PLB/C1 and EWH/C1
// must be able to coexist. `siteCode` must be the site of the charger being created/edited
// (looked up by the caller via its hotel), so the collision check only looks at other chargers
// belonging to hotels of that SAME site.
async function assertNoActiveConnectorCollision(
  pool: Pool,
  excludeChargerId: string | null,
  siteCode: string,
  connectorNumbers: number[]
): Promise<string | null> {
  const uniqueNumbers = [...new Set(connectorNumbers)];
  if (uniqueNumbers.length === 0) return null;
  const placeholders = uniqueNumbers.map(() => '?').join(',');
  const params: any[] = [siteCode, ...uniqueNumbers];
  let excludeClause = '';
  if (excludeChargerId) {
    excludeClause = 'AND c.id != ?';
    params.push(excludeChargerId);
  }
  const [rows]: any = await pool.query(
    `SELECT cc.connector_number, c.id AS charger_id, c.name AS charger_name
     FROM charger_connectors cc
     JOIN chargers c ON c.id = cc.charger_id
     JOIN hotels h ON h.id = c.hotel_id
     WHERE h.site_code = ?
       AND cc.connector_number IN (${placeholders})
       AND cc.is_active = TRUE
       AND c.is_active = TRUE
       AND c.archived_at IS NULL
       ${excludeClause}`,
    params
  );
  if (rows.length === 0) return null;
  const conflict = rows[0];
  return (
    `Connector ${conflict.connector_number} is already active on another charger ("${conflict.charger_name}") on site "${siteCode}". ` +
    `The current OCPP contract has no charge-point identifier alongside the site+connector number, ` +
    `so it is not possible to safely tell apart started/stopped events from two active chargers sharing the same ` +
    `site+number. Deactivate or archive the other charger first, choose a different connector number, or leave this ` +
    `charger without a connector for now (it can be assigned later).`
  );
}

// Looks up the site_code of the hotel a charger belongs to (or will belong to). Used so the
// collision check above is always scoped correctly, without trusting any site value a client might submit.
async function getHotelSiteCode(pool: Pool, hotelId: string): Promise<string | null> {
  const [rows]: any = await pool.query('SELECT site_code FROM hotels WHERE id = ?', [hotelId]);
  return rows.length > 0 ? rows[0].site_code : null;
}

const SITE_CODE_REGEX = /^[a-z][a-z0-9_-]{1,19}$/;

function normalizeSiteCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().toLowerCase();
  return SITE_CODE_REGEX.test(trimmed) ? trimmed : null;
}

export function registerChargerRoutes(app: Express, pool: Pool) {
  const router = app;

  // --- Global settings ---
  router.get('/api/admin/settings/public-base-url', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT setting_value, updated_at, updated_by FROM app_settings WHERE setting_key = ?', [
        PUBLIC_BASE_URL_SETTING_KEY,
      ]);
      if (rows.length === 0) {
        res.json({ publicBaseUrl: DEFAULT_PUBLIC_BASE_URL, source: 'environment-default', updatedAt: null, updatedBy: null });
        return;
      }
      res.json({
        publicBaseUrl: String(rows[0].setting_value).replace(/\/+$/, ''),
        source: 'database',
        updatedAt: rows[0].updated_at,
        updatedBy: rows[0].updated_by,
      });
    } catch (error) {
      console.error('Error reading public base URL setting:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/settings/public-base-url', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const validation = validatePublicBaseUrl(req.body?.publicBaseUrl);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }
      const updatedBy = typeof req.body?.updatedBy === 'string' ? req.body.updatedBy.trim().slice(0, 100) || null : null;
      await pool.query(
        `INSERT INTO app_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
        [PUBLIC_BASE_URL_SETTING_KEY, validation.normalized, updatedBy]
      );
      res.json({
        status: 'success',
        publicBaseUrl: validation.normalized,
        note: 'This only changes how QR codes/links are generated. It does not deploy the application, configure DNS, or make the domain reachable — that is handled separately by whoever manages the server/proxy.',
      });
    } catch (error) {
      console.error('Error saving public base URL setting:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Hotels / sites ---
  router.get('/api/admin/hotels', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT h.id, h.name, h.site_code, h.is_demo, h.created_at,
                (SELECT COUNT(*) FROM chargers c WHERE c.hotel_id = h.id AND c.archived_at IS NULL) AS charger_count
         FROM hotels h ORDER BY h.site_code ASC, h.name ASC`
      );
      res.json({ hotels: rows });
    } catch (error) {
      console.error('Error listing hotels:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Lists the known EWH sites in use (e.g. 'plb', 'ewh') so the admin UI can offer a dropdown
  // instead of free text, without hardcoding the list of sites anywhere in code.
  router.get('/api/admin/sites', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(
        `SELECT site_code, COUNT(*) AS hotel_count FROM hotels GROUP BY site_code ORDER BY site_code ASC`
      );
      res.json({ sites: rows.map((r: any) => ({ siteCode: r.site_code, hotelCount: r.hotel_count })) });
    } catch (error) {
      console.error('Error listing sites:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/hotels', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, siteCode } = req.body;
      if (!name?.trim()) {
        res.status(400).json({ error: 'Hotel name is required.' });
        return;
      }
      const normalizedSite = normalizeSiteCode(siteCode ?? 'plb');
      if (!normalizedSite) {
        res.status(400).json({
          error: 'Site code must be 2-20 lowercase letters/digits/hyphens/underscores, starting with a letter (e.g. "plb", "ewh").',
        });
        return;
      }
      const id = randomUUID();
      await pool.query(`INSERT INTO hotels (id, name, site_code, is_demo) VALUES (?, ?, ?, FALSE)`, [
        id,
        name.trim(),
        normalizedSite,
      ]);
      res.status(201).json({ id, siteCode: normalizedSite });
    } catch (error) {
      console.error('Error creating hotel:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/hotels/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, siteCode } = req.body;
      if (!name?.trim()) {
        res.status(400).json({ error: 'Hotel name is required.' });
        return;
      }
      if (siteCode !== undefined) {
        const normalizedSite = normalizeSiteCode(siteCode);
        if (!normalizedSite) {
          res.status(400).json({
            error: 'Site code must be 2-20 lowercase letters/digits/hyphens/underscores, starting with a letter (e.g. "plb", "ewh").',
          });
          return;
        }
        // Changing a hotel's site while it has active chargers could silently create cross-site
        // connector collisions; block it the same way as any other active-connector collision.
        const [activeConnectors]: any = await pool.query(
          `SELECT cc.connector_number FROM charger_connectors cc
           JOIN chargers c ON c.id = cc.charger_id
           WHERE c.hotel_id = ? AND cc.is_active = TRUE AND c.is_active = TRUE AND c.archived_at IS NULL`,
          [req.params.id]
        );
        if (activeConnectors.length > 0) {
          const collision = await assertNoActiveConnectorCollision(
            pool,
            null,
            normalizedSite,
            activeConnectors.map((r: any) => r.connector_number)
          );
          if (collision) {
            res.status(409).json({ error: `Cannot move this hotel to site "${normalizedSite}": ${collision}` });
            return;
          }
        }
        const [result]: any = await pool.query(`UPDATE hotels SET name = ?, site_code = ? WHERE id = ?`, [
          name.trim(),
          normalizedSite,
          req.params.id,
        ]);
        if (result.affectedRows === 0) {
          res.status(404).json({ error: 'Hotel not found.' });
          return;
        }
        res.json({ status: 'success' });
        return;
      }
      const [result]: any = await pool.query(`UPDATE hotels SET name = ? WHERE id = ?`, [name.trim(), req.params.id]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Hotel not found.' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error updating hotel:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Read-only guidance for the "+ New charger" / connector editing UI: which connector numbers are
  // currently active, and on which charger, so an administrator can pick a free number up front
  // instead of hitting a collision error after submitting the form.
  router.get('/api/admin/chargers/connector-usage', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT cc.connector_number, c.id AS charger_id, c.name AS charger_name, h.name AS hotel_name, h.site_code
         FROM charger_connectors cc
         JOIN chargers c ON c.id = cc.charger_id
         JOIN hotels h ON h.id = c.hotel_id
         WHERE cc.is_active = TRUE AND c.is_active = TRUE AND c.archived_at IS NULL
         ORDER BY h.site_code ASC, cc.connector_number ASC`
      );
      res.json({
        inUse: (rows as any[]).map((r) => ({
          siteCode: r.site_code,
          connectorNumber: r.connector_number,
          chargerId: r.charger_id,
          chargerName: r.charger_name,
          hotelName: r.hotel_name,
        })),
      });
    } catch (error) {
      console.error('Error listing connector usage:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Chargers ---
  router.get('/api/admin/chargers', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      const [chargerRows]: any = await pool.query(
        `SELECT c.id, c.hotel_id, h.name AS hotel_name, h.site_code, c.name, c.public_hash, c.ocpp_charge_point_label,
                c.is_active, c.is_demo, c.archived_at, c.created_at, c.updated_at
         FROM chargers c JOIN hotels h ON h.id = c.hotel_id
         ${includeArchived ? '' : 'WHERE c.archived_at IS NULL'}
         ORDER BY h.site_code ASC, h.name ASC, c.name ASC`
      );
      const [connectorRows]: any = await pool.query(
        `SELECT charger_id, connector_number, label, is_active FROM charger_connectors ORDER BY connector_number ASC`
      );
      const connectorsByCharger = new Map<string, any[]>();
      for (const row of connectorRows) {
        const list = connectorsByCharger.get(row.charger_id) || [];
        list.push({ connectorNumber: row.connector_number, label: row.label, isActive: Boolean(row.is_active) });
        connectorsByCharger.set(row.charger_id, list);
      }
      const base = await getPublicBaseUrl(pool);
      const chargers = chargerRows.map((c: any) => {
        const connectors = connectorsByCharger.get(c.id) || [];
        return {
          id: c.id,
          hotelId: c.hotel_id,
          hotelName: c.hotel_name,
          siteCode: c.site_code,
          name: c.name,
          publicHash: c.public_hash,
          publicUrl: `${base}/bluebird/${c.public_hash}`,
          ocppChargePointLabel: c.ocpp_charge_point_label,
          isActive: Boolean(c.is_active),
          isDemo: Boolean(c.is_demo),
          archivedAt: c.archived_at,
          createdAt: c.created_at,
          updatedAt: c.updated_at,
          connectors,
          // Draft/pending: registered and QR-ready, but cannot receive any real OCPP correlation,
          // email notification or user_event yet because no connector number is assigned.
          ocppStatus: connectors.length === 0 ? 'draft' : 'mapped',
        };
      });
      res.json({ chargers });
    } catch (error) {
      console.error('Error listing chargers:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/chargers/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(
        `SELECT c.*, h.name AS hotel_name, h.site_code FROM chargers c JOIN hotels h ON h.id = c.hotel_id WHERE c.id = ?`,
        [req.params.id]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      const c = rows[0];
      const [connectorRows]: any = await pool.query(
        `SELECT connector_number, label, is_active FROM charger_connectors WHERE charger_id = ? ORDER BY connector_number ASC`,
        [req.params.id]
      );
      res.json({
        charger: {
          id: c.id,
          hotelId: c.hotel_id,
          hotelName: c.hotel_name,
          siteCode: c.site_code,
          name: c.name,
          publicHash: c.public_hash,
          publicUrl: await publicUrlFor(pool, c.public_hash),
          ocppChargePointLabel: c.ocpp_charge_point_label,
          isActive: Boolean(c.is_active),
          isDemo: Boolean(c.is_demo),
          archivedAt: c.archived_at,
          connectors: connectorRows.map((r: any) => ({ connectorNumber: r.connector_number, label: r.label, isActive: Boolean(r.is_active) })),
        },
      });
    } catch (error) {
      console.error('Error fetching charger:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/chargers', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { hotelId, name, ocppChargePointLabel, connectors } = req.body;
      if (!hotelId || !name?.trim()) {
        res.status(400).json({ error: 'Hotel and charger name are required.' });
        return;
      }
      // Connectors are OPTIONAL: a charger can be registered as a draft (no OCPP connector
      // assigned yet) and still get a working public hash/QR code immediately. See file header.
      const connectorList = Array.isArray(connectors) ? connectors : [];
      for (const conn of connectorList) {
        const num = Number(conn?.connectorNumber);
        if (!Number.isInteger(num) || num < 1) {
          res.status(400).json({ error: 'Each connector needs a valid whole connector number (1 or greater).' });
          return;
        }
      }

      const [hotelRows]: any = await pool.query('SELECT site_code FROM hotels WHERE id = ?', [hotelId]);
      if (hotelRows.length === 0) {
        res.status(404).json({ error: 'Hotel not found.' });
        return;
      }
      const siteCode = hotelRows[0].site_code;

      // New chargers are created ACTIVE by default: check for collisions BEFORE inserting anything.
      // Skipped entirely when connectorList is empty (a draft charger can never collide).
      const collision = await assertNoActiveConnectorCollision(
        pool,
        null,
        siteCode,
        connectorList.map((c: any) => Number(c.connectorNumber))
      );
      if (collision) {
        res.status(409).json({ error: collision });
        return;
      }

      const id = randomUUID();
      const hash = await generateUniqueHash(pool);
      await pool.query(
        `INSERT INTO chargers (id, hotel_id, name, public_hash, ocpp_charge_point_label, is_active, is_demo)
         VALUES (?, ?, ?, ?, ?, TRUE, FALSE)`,
        [id, hotelId, name.trim(), hash, ocppChargePointLabel?.trim() || null]
      );
      for (const conn of connectorList) {
        await pool.query(
          `INSERT INTO charger_connectors (charger_id, connector_number, label, is_active) VALUES (?, ?, ?, TRUE)`,
          [id, Number(conn.connectorNumber), conn.label?.trim() || null]
        );
      }
      const publicUrl = await publicUrlFor(pool, hash);
      res.status(201).json({ id, publicHash: hash, publicUrl, ocppStatus: connectorList.length === 0 ? 'draft' : 'mapped' });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'A connector with that number already exists for this charger.' });
        return;
      }
      console.error('Error creating charger:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/chargers/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, ocppChargePointLabel, connectors } = req.body;
      if (!name?.trim()) {
        res.status(400).json({ error: 'Charger name is required.' });
        return;
      }
      const [existing]: any = await pool.query('SELECT is_active, hotel_id FROM chargers WHERE id = ?', [req.params.id]);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      await pool.query(`UPDATE chargers SET name = ?, ocpp_charge_point_label = ? WHERE id = ?`, [
        name.trim(),
        ocppChargePointLabel?.trim() || null,
        req.params.id,
      ]);

      if (Array.isArray(connectors)) {
        // Empty array is allowed: it turns the charger back into a draft (no connector assigned).
        for (const conn of connectors) {
          const num = Number(conn?.connectorNumber);
          if (!Number.isInteger(num) || num < 1) {
            res.status(400).json({ error: 'Each connector needs a valid whole connector number (1 or greater).' });
            return;
          }
        }
        // Only matters to check collisions if THIS charger is active and the connector would stay
        // active after the change: an inactive charger/connector never receives real traffic.
        if (existing[0].is_active) {
          const siteCode = await getHotelSiteCode(pool, existing[0].hotel_id);
          const activeNumbers = connectors.filter((c: any) => c.isActive !== false).map((c: any) => Number(c.connectorNumber));
          const collision = await assertNoActiveConnectorCollision(pool, req.params.id, siteCode || 'plb', activeNumbers);
          if (collision) {
            res.status(409).json({ error: collision });
            return;
          }
        }
        // Simple replace of the connector list (as valid as a diff, and much simpler to reason
        // about); does not affect existing trial_sessions/charging_sessions, which reference the
        // connector_number directly, not this table.
        await pool.query('DELETE FROM charger_connectors WHERE charger_id = ?', [req.params.id]);
        for (const conn of connectors) {
          await pool.query(
            `INSERT INTO charger_connectors (charger_id, connector_number, label, is_active) VALUES (?, ?, ?, ?)`,
            [req.params.id, Number(conn.connectorNumber), conn.label?.trim() || null, conn.isActive !== false]
          );
        }
      }
      res.json({ status: 'success' });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Duplicate connector number for this charger.' });
        return;
      }
      console.error('Error updating charger:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/chargers/:id/toggle-active', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { isActive } = req.body;
      if (isActive) {
        const [chargerRows]: any = await pool.query('SELECT hotel_id FROM chargers WHERE id = ?', [req.params.id]);
        if (chargerRows.length === 0) {
          res.status(404).json({ error: 'Charger not found.' });
          return;
        }
        const siteCode = (await getHotelSiteCode(pool, chargerRows[0].hotel_id)) || 'plb';
        const [connectorRows]: any = await pool.query(
          'SELECT connector_number FROM charger_connectors WHERE charger_id = ? AND is_active = TRUE',
          [req.params.id]
        );
        const collision = await assertNoActiveConnectorCollision(
          pool,
          req.params.id,
          siteCode,
          connectorRows.map((r: any) => r.connector_number)
        );
        if (collision) {
          res.status(409).json({ error: collision });
          return;
        }
      }
      const [result]: any = await pool.query(`UPDATE chargers SET is_active = ? WHERE id = ? AND archived_at IS NULL`, [
        Boolean(isActive),
        req.params.id,
      ]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Charger not found or already archived.' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error changing charger status:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Regenerate hash: explicit administrative action. QR codes already printed with the previous
  // hash will stop working (warning shown in the frontend before confirming).
  router.post('/api/admin/chargers/:id/regenerate-hash', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [existing]: any = await pool.query('SELECT 1 FROM chargers WHERE id = ?', [req.params.id]);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      const hash = await generateUniqueHash(pool);
      await pool.query('UPDATE chargers SET public_hash = ? WHERE id = ?', [hash, req.params.id]);
      res.json({ publicHash: hash, publicUrl: await publicUrlFor(pool, hash) });
    } catch (error) {
      console.error('Error regenerating identifier:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Manual public identifier (Jorit, 2026-12-11): lets EWH print QR codes first and assign that
  // identifier to a charger later. Same URL-safe format as generated ones; must be unique.
  router.put('/api/admin/chargers/:id/public-hash', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const raw = typeof req.body?.publicHash === 'string' ? req.body.publicHash.trim().toLowerCase() : '';
      if (!PUBLIC_HASH_REGEX.test(raw)) {
        res.status(400).json({
          error: 'Public identifier must be 6-32 characters: lowercase letters, digits and hyphens, starting and ending with a letter or digit.',
        });
        return;
      }
      if (req.body?.confirmInvalidatePrintedQr !== true) {
        res.status(400).json({ error: 'Explicit confirmation is required: previously printed QR codes will stop working.' });
        return;
      }
      const [existing]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      if (existing[0].public_hash === raw) {
        res.json({ publicHash: raw, publicUrl: await publicUrlFor(pool, raw), unchanged: true });
        return;
      }
      const [taken]: any = await pool.query('SELECT 1 FROM chargers WHERE public_hash = ? AND id <> ? LIMIT 1', [raw, req.params.id]);
      if (taken.length > 0) {
        res.status(409).json({ error: 'This public identifier is already assigned to another charger (including archived ones).' });
        return;
      }
      await pool.query('UPDATE chargers SET public_hash = ? WHERE id = ?', [raw, req.params.id]);
      res.json({ publicHash: raw, publicUrl: await publicUrlFor(pool, raw) });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'This public identifier is already assigned to another charger (including archived ones).' });
        return;
      }
      console.error('Error updating public identifier:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Archive (preferred): non-destructive alternative to deletion. Deactivates and hides the charger
  // from the default view without losing any history.
  router.post('/api/admin/chargers/:id/archive', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [result]: any = await pool.query(
        `UPDATE chargers SET archived_at = NOW(), is_active = FALSE WHERE id = ? AND archived_at IS NULL`,
        [req.params.id]
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Charger not found or already archived.' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error archiving charger:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Real deletion: ONLY allowed if the charger never had any survey sessions (no historical
  // references). Otherwise, the caller is asked to use "Archive" instead.
  router.delete('/api/admin/chargers/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      const [refRows]: any = await pool.query('SELECT COUNT(*) AS cnt FROM trial_sessions WHERE charge_point_id = ?', [
        rows[0].public_hash,
      ]);
      if (refRows[0].cnt > 0) {
        res.status(409).json({
          error: 'This charger has historical survey/session references. Use "Archive" instead of deleting it.',
        });
        return;
      }
      await pool.query('DELETE FROM chargers WHERE id = ?', [req.params.id]);
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error deleting charger:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- QR preview / download (admin, requires token) ---
  router.get('/api/admin/chargers/:id/qr.png', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      const buffer = await QRCode.toBuffer(await publicUrlFor(pool, rows[0].public_hash), {
        type: 'png',
        width: 512,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (error) {
      console.error('Error generating QR (png):', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/chargers/:id/qr.svg', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Charger not found.' });
        return;
      }
      const svg = await QRCode.toString(await publicUrlFor(pool, rows[0].public_hash), {
        type: 'svg',
        width: 512,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      res.send(svg);
    } catch (error) {
      console.error('Error generating QR (svg):', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
