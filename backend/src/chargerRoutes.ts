// Charger Management (petición Eduardo/Jorit 26/11/2026): gestión dinámica de hoteles, cargadores
// y conectores desde el panel admin, con identificadores QR públicos persistentes. Jorit podrá
// añadir hoteles/cargadores nuevos sin tocar código ni reconstruir Docker.
//
// IMPORTANTE: un "cargador" (con su propio hash público) NO es lo mismo que un "conector OCPP"
// (connector_number). El sandbox actual de EWH solo emite eventos para connector_number 1-4 (ver
// mqtt-bridge/src/validator.js: CONNECTOR_SESSION_ID_REGEX = /^plb_cs_c([1-4])_session$/) — esta
// restricción es del sandbox real de EWH, no de este código, y no se intenta eludir aquí. Esta
// gestión de cargadores es un nivel de organización/QR por ENCIMA del mismo connector_number que ya
// usan charging_sessions/ocpp_events_log/trial_sessions: no se toca ninguna tabla ni lógica de
// correlación existente.
//
// Tres identificadores DISTINTOS, para evitar confundirlos (hallazgo 26/11/2026):
// 1. `chargers.public_hash` (p. ej. "vbm403rxu3"): identificador PÚBLICO del QR, generado aquí,
//    aleatorio. Solo sirve para resolver /bluebird/:hash al cargador correcto. Viaja hasta
//    `trial_sessions.charge_point_id` como una ETIQUETA de origen de sesión (auditoría/histórico),
//    pero la correlación OCPP NUNCA lo lee ni lo necesita.
// 2. `chargers.ocpp_charge_point_label`: campo LIBRE, documentacional. El contrato MQTT confirmado
//    por Jorit (docs/CONTRACTS.md) no incluye ningún identificador de punto de carga en el payload,
//    así que este campo no se valida ni se cruza con nada que llegue por MQTT. Útil como nota
//    humana hasta que EWH confirme un identificador técnico real.
// 3. `charger_connectors.connector_number`: el ÚNICO identificador que participa en la correlación
//    real (= el mismo valor que `trial_sessions.charger_number`/`charging_sessions.connector_number`
//    de siempre). Por eso `assertNoActiveConnectorCollision` (más abajo) impide que dos cargadores
//    ACTIVOS distintos compartan el mismo número: sería indistinguible para
//    `ocpp-consumer/src/correlation.js`, que no conoce ni el hash ni la etiqueta OCPP.
import crypto from 'crypto';
import { randomUUID } from 'crypto';
import QRCode from 'qrcode';
import { Request, Response, Express } from 'express';
import type { Pool } from 'mysql2/promise';
import { requireAdminToken } from './adminRoutes';

// URL pública base usada para construir la URL de cada QR (/bluebird/:hash). Configurable por
// entorno (nunca hardcodeada en el frontend): localhost en desarrollo, el dominio real de EWH
// (https://laden.energiewendeinfrastruktur.de) en el despliegue futuro. Única fuente de verdad:
// tanto la imagen QR como el texto "Copy URL" en el panel admin se generan a partir de este mismo
// valor, para garantizar que ambos coincidan siempre con lo que realmente sirve el proxy.
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');

const HASH_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const HASH_LENGTH = 10;

// Generación criptográficamente segura (crypto.randomBytes), no determinista, no derivada de
// ningún dato del cargador. El identificador resultante NO es una contraseña ni sustituye ningún
// control de acceso administrativo: solo identifica públicamente qué cargador abrir.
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
  // Astronómicamente improbable (36^10 combinaciones): si ocurre, algo está mal configurado.
  throw new Error('No se pudo generar un identificador único tras varios intentos');
}

function publicUrlFor(hash: string): string {
  return `${PUBLIC_BASE_URL}/bluebird/${hash}`;
}

// --- Salvaguarda de correlación OCPP (hallazgo 26/11/2026, ver docs/PENDING_DECISIONS.md #12) ---
// El contrato MQTT confirmado por Jorit (docs/CONTRACTS.md) solo expone, por evento, un número de
// conector global (`id: "plb_cs_c<1-4>_session"`) — ningún identificador de punto de carga/estación
// acompaña al evento. `ocpp-consumer/src/correlation.js` (attemptCorrelation) busca candidatos
// ÚNICAMENTE por `trial_sessions.charger_number = connectorNumber`, sin ningún otro criterio: no
// tiene forma de saber "de qué cargador físico" vino un evento más allá del número de conector.
// Por tanto, dos cargadores ACTIVOS distintos que reutilicen el mismo connector_number serían
// indistinguibles para la correlación real (riesgo de mezclar sesiones/correos entre cargadores
// distintos). En vez de intentar "adivinar" la correlación después, esta función bloquea la
// configuración insegura en el momento de crear/editar/activar un cargador.
async function assertNoActiveConnectorCollision(
  pool: Pool,
  excludeChargerId: string | null,
  connectorNumbers: number[]
): Promise<string | null> {
  const uniqueNumbers = [...new Set(connectorNumbers)];
  if (uniqueNumbers.length === 0) return null;
  const placeholders = uniqueNumbers.map(() => '?').join(',');
  const params: any[] = [...uniqueNumbers];
  let excludeClause = '';
  if (excludeChargerId) {
    excludeClause = 'AND c.id != ?';
    params.push(excludeChargerId);
  }
  const [rows]: any = await pool.query(
    `SELECT cc.connector_number, c.id AS charger_id, c.name AS charger_name
     FROM charger_connectors cc
     JOIN chargers c ON c.id = cc.charger_id
     WHERE cc.connector_number IN (${placeholders})
       AND cc.is_active = TRUE
       AND c.is_active = TRUE
       AND c.archived_at IS NULL
       ${excludeClause}`,
    params
  );
  if (rows.length === 0) return null;
  const conflict = rows[0];
  return (
    `El conector ${conflict.connector_number} ya está activo en otro cargador ("${conflict.charger_name}"). ` +
    `El contrato OCPP actual no incluye ningún identificador de punto de carga junto al número de conector ` +
    `(ver docs/CONTRACTS.md), por lo que no es posible distinguir de forma segura los eventos started/stopped ` +
    `de dos cargadores activos con el mismo número. Desactiva primero el otro cargador, archívalo, o usa un ` +
    `número de conector distinto.`
  );
}

export function registerChargerRoutes(app: Express, pool: Pool) {
  const router = app;

  // --- Hoteles / sites ---
  router.get('/api/admin/hotels', requireAdminToken, async (_req: Request, res: Response) => {
    try {
      const [rows] = await pool.query(
        `SELECT h.id, h.name, h.is_demo, h.created_at,
                (SELECT COUNT(*) FROM chargers c WHERE c.hotel_id = h.id AND c.archived_at IS NULL) AS charger_count
         FROM hotels h ORDER BY h.name ASC`
      );
      res.json({ hotels: rows });
    } catch (error) {
      console.error('Error listando hoteles:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/hotels', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name } = req.body;
      if (!name?.trim()) {
        res.status(400).json({ error: 'name es obligatorio' });
        return;
      }
      const id = randomUUID();
      await pool.query(`INSERT INTO hotels (id, name, is_demo) VALUES (?, ?, FALSE)`, [id, name.trim()]);
      res.status(201).json({ id });
    } catch (error) {
      console.error('Error creando hotel:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/hotels/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name } = req.body;
      if (!name?.trim()) {
        res.status(400).json({ error: 'name es obligatorio' });
        return;
      }
      const [result]: any = await pool.query(`UPDATE hotels SET name = ? WHERE id = ?`, [name.trim(), req.params.id]);
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Hotel no encontrado' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error actualizando hotel:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Cargadores ---
  router.get('/api/admin/chargers', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      const [chargerRows]: any = await pool.query(
        `SELECT c.id, c.hotel_id, h.name AS hotel_name, c.name, c.public_hash, c.ocpp_charge_point_label,
                c.is_active, c.is_demo, c.archived_at, c.created_at, c.updated_at
         FROM chargers c JOIN hotels h ON h.id = c.hotel_id
         ${includeArchived ? '' : 'WHERE c.archived_at IS NULL'}
         ORDER BY h.name ASC, c.name ASC`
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
      const chargers = chargerRows.map((c: any) => ({
        id: c.id,
        hotelId: c.hotel_id,
        hotelName: c.hotel_name,
        name: c.name,
        publicHash: c.public_hash,
        publicUrl: publicUrlFor(c.public_hash),
        ocppChargePointLabel: c.ocpp_charge_point_label,
        isActive: Boolean(c.is_active),
        isDemo: Boolean(c.is_demo),
        archivedAt: c.archived_at,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        connectors: connectorsByCharger.get(c.id) || [],
      }));
      res.json({ chargers });
    } catch (error) {
      console.error('Error listando cargadores:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/chargers/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query(
        `SELECT c.*, h.name AS hotel_name FROM chargers c JOIN hotels h ON h.id = c.hotel_id WHERE c.id = ?`,
        [req.params.id]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Cargador no encontrado' });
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
          name: c.name,
          publicHash: c.public_hash,
          publicUrl: publicUrlFor(c.public_hash),
          ocppChargePointLabel: c.ocpp_charge_point_label,
          isActive: Boolean(c.is_active),
          isDemo: Boolean(c.is_demo),
          archivedAt: c.archived_at,
          connectors: connectorRows.map((r: any) => ({ connectorNumber: r.connector_number, label: r.label, isActive: Boolean(r.is_active) })),
        },
      });
    } catch (error) {
      console.error('Error obteniendo cargador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/chargers', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { hotelId, name, ocppChargePointLabel, connectors } = req.body;
      if (!hotelId || !name?.trim()) {
        res.status(400).json({ error: 'hotelId y name son obligatorios' });
        return;
      }
      const connectorList = Array.isArray(connectors) ? connectors : [];
      if (connectorList.length === 0) {
        res.status(400).json({ error: 'Debe especificar al menos un conector (connectorNumber)' });
        return;
      }
      for (const conn of connectorList) {
        const num = Number(conn?.connectorNumber);
        if (!Number.isInteger(num) || num < 1) {
          res.status(400).json({ error: 'Cada conector requiere un connectorNumber entero válido (>=1)' });
          return;
        }
      }

      const [hotelRows]: any = await pool.query('SELECT 1 FROM hotels WHERE id = ?', [hotelId]);
      if (hotelRows.length === 0) {
        res.status(404).json({ error: 'Hotel no encontrado' });
        return;
      }

      // Cargadores nuevos se crean ACTIVOS por defecto: verificar ANTES de insertar nada.
      const collision = await assertNoActiveConnectorCollision(
        pool,
        null,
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
      res.status(201).json({ id, publicHash: hash, publicUrl: publicUrlFor(hash) });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        res.status(409).json({ error: 'Ya existe un conector con ese número para este cargador' });
        return;
      }
      console.error('Error creando cargador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.put('/api/admin/chargers/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { name, ocppChargePointLabel, connectors } = req.body;
      if (!name?.trim()) {
        res.status(400).json({ error: 'name es obligatorio' });
        return;
      }
      const [existing]: any = await pool.query('SELECT is_active FROM chargers WHERE id = ?', [req.params.id]);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Cargador no encontrado' });
        return;
      }
      await pool.query(`UPDATE chargers SET name = ?, ocpp_charge_point_label = ? WHERE id = ?`, [
        name.trim(),
        ocppChargePointLabel?.trim() || null,
        req.params.id,
      ]);

      if (Array.isArray(connectors)) {
        if (connectors.length === 0) {
          res.status(400).json({ error: 'Debe conservar al menos un conector' });
          return;
        }
        for (const conn of connectors) {
          const num = Number(conn?.connectorNumber);
          if (!Number.isInteger(num) || num < 1) {
            res.status(400).json({ error: 'Cada conector requiere un connectorNumber entero válido (>=1)' });
            return;
          }
        }
        // Solo importa colisionar con otro cargador si ESTE cargador está activo y el conector
        // quedaría activo tras el cambio: un cargador/conector inactivo no recibe tráfico real.
        if (existing[0].is_active) {
          const activeNumbers = connectors.filter((c: any) => c.isActive !== false).map((c: any) => Number(c.connectorNumber));
          const collision = await assertNoActiveConnectorCollision(pool, req.params.id, activeNumbers);
          if (collision) {
            res.status(409).json({ error: collision });
            return;
          }
        }
        // Reemplazo simple de la lista de conectores (igual de válido que un diff, y mucho más
        // simple de razonar); no afecta a trial_sessions/charging_sessions ya existentes, que
        // referencian directamente el connector_number, no esta tabla.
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
        res.status(409).json({ error: 'Conectores duplicados (connectorNumber repetido)' });
        return;
      }
      console.error('Error actualizando cargador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/api/admin/chargers/:id/toggle-active', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const { isActive } = req.body;
      if (isActive) {
        const [connectorRows]: any = await pool.query(
          'SELECT connector_number FROM charger_connectors WHERE charger_id = ? AND is_active = TRUE',
          [req.params.id]
        );
        const collision = await assertNoActiveConnectorCollision(
          pool,
          req.params.id,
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
        res.status(404).json({ error: 'Cargador no encontrado o archivado' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error cambiando estado del cargador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Regenerar hash: acción administrativa explícita. Los QR/URLs ya impresos con el hash anterior
  // dejarán de funcionar (advertencia mostrada en el frontend antes de confirmar).
  router.post('/api/admin/chargers/:id/regenerate-hash', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [existing]: any = await pool.query('SELECT 1 FROM chargers WHERE id = ?', [req.params.id]);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Cargador no encontrado' });
        return;
      }
      const hash = await generateUniqueHash(pool);
      await pool.query('UPDATE chargers SET public_hash = ? WHERE id = ?', [hash, req.params.id]);
      res.json({ publicHash: hash, publicUrl: publicUrlFor(hash) });
    } catch (error) {
      console.error('Error regenerando identificador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Archivado (preferido): alternativa no destructiva al borrado. Desactiva y oculta el cargador
  // de la vista por defecto sin perder ningún historial.
  router.post('/api/admin/chargers/:id/archive', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [result]: any = await pool.query(
        `UPDATE chargers SET archived_at = NOW(), is_active = FALSE WHERE id = ? AND archived_at IS NULL`,
        [req.params.id]
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Cargador no encontrado o ya archivado' });
        return;
      }
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error archivando cargador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Borrado real: SOLO permitido si el cargador nunca tuvo encuestas asociadas (sin referencias
  // históricas). En cualquier otro caso, se pide usar "archivar" en su lugar.
  router.delete('/api/admin/chargers/:id', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Cargador no encontrado' });
        return;
      }
      const [refRows]: any = await pool.query('SELECT COUNT(*) AS cnt FROM trial_sessions WHERE charge_point_id = ?', [
        rows[0].public_hash,
      ]);
      if (refRows[0].cnt > 0) {
        res.status(409).json({
          error: 'Este cargador tiene encuestas/sesiones históricas asociadas. Usa "Archivar" en lugar de eliminar.',
        });
        return;
      }
      await pool.query('DELETE FROM chargers WHERE id = ?', [req.params.id]);
      res.json({ status: 'success' });
    } catch (error) {
      console.error('Error eliminando cargador:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // --- Vista previa / descarga del QR (admin, requiere token) ---
  router.get('/api/admin/chargers/:id/qr.png', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Cargador no encontrado' });
        return;
      }
      const buffer = await QRCode.toBuffer(publicUrlFor(rows[0].public_hash), {
        type: 'png',
        width: 512,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (error) {
      console.error('Error generando QR (png):', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/api/admin/chargers/:id/qr.svg', requireAdminToken, async (req: Request, res: Response) => {
    try {
      const [rows]: any = await pool.query('SELECT public_hash FROM chargers WHERE id = ?', [req.params.id]);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Cargador no encontrado' });
        return;
      }
      const svg = await QRCode.toString(publicUrlFor(rows[0].public_hash), {
        type: 'svg',
        width: 512,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      res.send(svg);
    } catch (error) {
      console.error('Error generando QR (svg):', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
