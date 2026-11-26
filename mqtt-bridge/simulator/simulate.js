// Simulador de eventos del OCPP Manager (EWH) para pruebas LOCALES de mqtt-bridge.
// Respeta el contrato oficial: { v, id, ts, event, transaction_id, reason?, issue?, info? }
// No debe usarse nunca contra el sandbox real.
const mqtt = require('mqtt');

const BROKER_URL = process.argv[3] || process.env.SIMULATOR_BROKER_URL || 'mqtt://127.0.0.1:1883';
const SCENARIO = process.argv[2] || 'normal';
const TOPIC_PREFIX = 'bluebird/plb/charging_sessions/ocpp_manager';

let fakeTransactionId = 90000;
function nextTransactionId() {
  fakeTransactionId += 1;
  return fakeTransactionId;
}

function sessionTopic(connector) {
  return `${TOPIC_PREFIX}/plb_cs_c${connector}_session`;
}

function sessionId(connector) {
  return `plb_cs_c${connector}_session`;
}

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function buildEvent(connector, event, transactionId, extra) {
  return {
    v: 1,
    id: sessionId(connector),
    ts: nowIso(),
    event,
    transaction_id: transactionId,
    ...extra,
  };
}

function log(message, meta) {
  console.log(`[SIMULADOR] ${message}`, meta ? JSON.stringify(meta) : '');
}

function publish(client, connector, payload, label) {
  return new Promise((resolve, reject) => {
    const topic = sessionTopic(connector);
    client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
      if (err) return reject(err);
      log(`Publicado [${label}] en ${topic}`, payload);
      resolve();
    });
  });
}

function publishRaw(client, connector, rawString, label) {
  return new Promise((resolve, reject) => {
    const topic = sessionTopic(connector);
    client.publish(topic, rawString, { qos: 1 }, (err) => {
      if (err) return reject(err);
      log(`Publicado [${label}] (raw) en ${topic}`, { raw: rawString });
      resolve();
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function scenarioNormal(client) {
  for (const connector of [1, 2, 3, 4]) {
    const txId = nextTransactionId();
    await publish(client, connector, buildEvent(connector, 'started', txId), `started c${connector}`);
    await delay(200);
    if (connector === 2) {
      await publish(
        client,
        connector,
        buildEvent(connector, 'issue', txId, { issue: 'connector_fault', info: 'Fallo simulado para pruebas' }),
        `issue c${connector}`
      );
      await delay(200);
    }
    await publish(
      client,
      connector,
      buildEvent(connector, 'stopped', txId, { reason: 'ev_full' }),
      `stopped c${connector}`
    );
    await delay(200);
  }
}

async function scenarioDuplicate(client) {
  const txId = nextTransactionId();
  const event = buildEvent(1, 'started', txId);
  await publish(client, 1, event, 'started c1 (original)');
  await delay(200);
  await publish(client, 1, event, 'started c1 (DUPLICADO intencional)');
}

async function scenarioMalformed(client) {
  await publishRaw(client, 1, '{ esto no es JSON válido ', 'JSON malformado intencional');
}

async function scenarioUnexpected(client) {
  // Evento con tipo desconocido no contemplado en el contrato.
  await publish(
    client,
    3,
    { v: 1, id: sessionId(3), ts: nowIso(), event: 'unknown_event', transaction_id: nextTransactionId() },
    'event desconocido intencional'
  );
  await delay(200);
  // Evento sin transaction_id (campo obligatorio ausente).
  await publishRaw(
    client,
    4,
    JSON.stringify({ v: 1, id: sessionId(4), ts: nowIso(), event: 'started' }),
    'campo transaction_id ausente intencional'
  );
}

const SCENARIOS = {
  normal: scenarioNormal,
  duplicate: scenarioDuplicate,
  malformed: scenarioMalformed,
  unexpected: scenarioUnexpected,
};

async function main() {
  const runner = SCENARIOS[SCENARIO];
  if (!runner) {
    console.error(`Escenario desconocido: ${SCENARIO}. Opciones: ${Object.keys(SCENARIOS).join(', ')}`);
    process.exit(1);
  }

  log(`Conectando al broker LOCAL de pruebas: ${BROKER_URL}`);
  const client = mqtt.connect(BROKER_URL, { protocolVersion: 4 });

  client.on('connect', async () => {
    log(`Conectado. Ejecutando escenario: ${SCENARIO}`);
    try {
      await runner(client);
    } catch (err) {
      console.error('[SIMULADOR] Error publicando eventos simulados:', err.message);
    } finally {
      client.end();
      log('Simulación finalizada.');
    }
  });

  client.on('error', (err) => {
    console.error('[SIMULADOR] Error de conexión:', err.message);
    process.exit(1);
  });
}

main();
