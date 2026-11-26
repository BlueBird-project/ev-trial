// Publicador de eventos OCPP DE DEMOSTRACIÓN, exclusivamente hacia el broker MQTT LOCAL de pruebas.
// Reutiliza exactamente el mismo topic/formato que el contrato real de EWH, pero:
//  - Añade `demo_marker`/`demo_run_id` (campos NO contractuales, el validador de mqtt-bridge los
//    ignora) para poder identificar y limpiar después ÚNICAMENTE los datos de esta demo.
//  - Usa un rango de transaction_id reservado para demo (900000000-999999999) que nunca colisiona
//    con IDs reales del sandbox.
//  - Tiene una salvaguarda estructural que RECHAZA publicar si la URL configurada apunta al sandbox real.
const mqtt = require('mqtt');
const logger = require('../logger');
const pool = require('../db');
const { localMqttUrl, SANDBOX_HOST, demoControlsEnabled } = require('./config');

const TOPIC_PREFIX = 'bluebird/plb/charging_sessions/ocpp_manager';
const DEMO_TX_MIN = 900000000;
const DEMO_TX_MAX = 999999999;
const VALID_EVENTS = ['started', 'stopped', 'issue'];

// Recuerda el último payload publicado por conector, para poder "repetir" exactamente el mismo
// mensaje (misma ts/transaction_id) y así demostrar la idempotencia del pipeline.
const lastPayloadByConnector = new Map();

function assertLocalOnly(url) {
  const host = new URL(url.replace('mqtt://', 'http://').replace('mqtts://', 'https://')).hostname;
  if (host === SANDBOX_HOST) {
    throw new Error(`Publicación de demo rechazada: '${url}' apunta al sandbox real de EWH. Prohibido.`);
  }
  return host;
}

function randomDemoTransactionId() {
  return DEMO_TX_MIN + Math.floor(Math.random() * (DEMO_TX_MAX - DEMO_TX_MIN));
}

// Recupera el transaction_id de demo "en curso" para un conector (el de su último 'started' de demo),
// para que 'stopped'/'issue' continúen la MISMA transacción en vez de inventar una nueva.
async function findCurrentDemoTransactionId(connectorNumber) {
  const cached = lastPayloadByConnector.get(connectorNumber);
  if (cached) return cached.transaction_id;

  const [rows] = await pool.query(
    `SELECT raw_payload FROM ocpp_events_log
     WHERE connector_number = ? AND event_type = 'started' AND JSON_EXTRACT(raw_payload, '$.demo_marker') IS NOT NULL
     ORDER BY id DESC LIMIT 1`,
    [connectorNumber]
  );
  if (rows.length === 0) return null;
  const payload = typeof rows[0].raw_payload === 'string' ? JSON.parse(rows[0].raw_payload) : rows[0].raw_payload;
  return payload.transaction_id;
}

async function publishDemoEvent({ connector, eventType, repeat, demoRunId, issueCode }) {
  if (!demoControlsEnabled) {
    throw new Error('Controles de demo deshabilitados (DEMO_CONTROLS_ENABLED != "true")');
  }

  const connectorNumber = Number(connector);
  if (![1, 2, 3, 4].includes(connectorNumber)) {
    throw new Error('connector debe ser 1, 2, 3 o 4');
  }

  let payload;

  if (repeat) {
    let previous = lastPayloadByConnector.get(connectorNumber);
    if (!previous) {
      // Caché en memoria vacía (p. ej. tras reiniciar el contenedor): se recupera el último evento
      // de demo real para ese conector desde el propio historial auditable (ocpp_events_log).
      const [rows] = await pool.query(
        `SELECT raw_payload FROM ocpp_events_log
         WHERE connector_number = ? AND JSON_EXTRACT(raw_payload, '$.demo_marker') IS NOT NULL
         ORDER BY id DESC LIMIT 1`,
        [connectorNumber]
      );
      if (rows.length > 0) {
        previous = typeof rows[0].raw_payload === 'string' ? JSON.parse(rows[0].raw_payload) : rows[0].raw_payload;
      }
    }
    if (!previous) {
      throw new Error(`No hay un evento previo para el conector ${connectorNumber} que repetir`);
    }
    payload = previous; // EXACTAMENTE el mismo objeto (mismo ts/transaction_id/event): duplicado real
  } else {
    if (!VALID_EVENTS.includes(eventType)) {
      throw new Error("eventType debe ser 'started', 'stopped' o 'issue'");
    }

    // 'started' siempre abre una transacción nueva; 'stopped'/'issue' continúan la sesión ya iniciada
    // en ese conector (igual que en un cargador real: un único transaction_id por sesión de carga).
    let transactionId;
    if (eventType === 'started') {
      transactionId = randomDemoTransactionId();
    } else {
      transactionId = await findCurrentDemoTransactionId(connectorNumber);
      if (!transactionId) {
        throw new Error(`No hay ninguna sesión de demo iniciada en el conector ${connectorNumber}; simula 'started' primero`);
      }
    }

    payload = {
      v: 1,
      id: `plb_cs_c${connectorNumber}_session`,
      ts: new Date().toISOString(),
      event: eventType,
      transaction_id: transactionId,
      demo_marker: 'integration-monitor',
      demo_run_id: demoRunId || null,
    };
    // 'issue' (opcional, contrato real): código de incidencia. Solo relevante para eventType='issue';
    // permite probar la allowlist de email-notifications con códigos ficticios en modo demo.
    if (eventType === 'issue' && issueCode) {
      payload.issue = String(issueCode);
    }
    lastPayloadByConnector.set(connectorNumber, payload);
  }

  const host = assertLocalOnly(localMqttUrl);
  const topic = `${TOPIC_PREFIX}/plb_cs_c${connectorNumber}_session`;
  const client = mqtt.connect(localMqttUrl, { protocolVersion: 4 });

  await new Promise((resolve, reject) => {
    client.on('connect', resolve);
    client.on('error', reject);
  });

  await new Promise((resolve, reject) => {
    client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
      client.end();
      if (err) return reject(err);
      resolve();
    });
  });

  logger.info('Evento demo publicado en broker LOCAL (nunca EWH)', {
    host,
    topic,
    transactionId: payload.transaction_id,
    eventType: payload.event,
    repeated: Boolean(repeat),
  });

  return { topic, payload, host };
}

module.exports = { publishDemoEvent, assertLocalOnly, randomDemoTransactionId };
