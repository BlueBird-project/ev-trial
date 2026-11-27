// Simulator for OCPP Manager (EWH) events, for LOCAL testing of mqtt-bridge.
// Respects the official contract: { v, id, ts, event, transaction_id, reason?, issue?, info? }
// Must never be used against the real sandbox.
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
  console.log(`[SIMULATOR] ${message}`, meta ? JSON.stringify(meta) : '');
}

function publish(client, connector, payload, label) {
  return new Promise((resolve, reject) => {
    const topic = sessionTopic(connector);
    client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
      if (err) return reject(err);
      log(`Published [${label}] on ${topic}`, payload);
      resolve();
    });
  });
}

function publishRaw(client, connector, rawString, label) {
  return new Promise((resolve, reject) => {
    const topic = sessionTopic(connector);
    client.publish(topic, rawString, { qos: 1 }, (err) => {
      if (err) return reject(err);
      log(`Published [${label}] (raw) on ${topic}`, { raw: rawString });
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
        buildEvent(connector, 'issue', txId, { issue: 'connector_fault', info: 'Simulated fault for testing' }),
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
  await publish(client, 1, event, 'started c1 (intentional DUPLICATE)');
}

async function scenarioMalformed(client) {
  await publishRaw(client, 1, '{ this is not valid JSON ', 'intentionally malformed JSON');
}

async function scenarioUnexpected(client) {
  // Event with an unknown type not covered by the contract.
  await publish(
    client,
    3,
    { v: 1, id: sessionId(3), ts: nowIso(), event: 'unknown_event', transaction_id: nextTransactionId() },
    'intentional unknown event'
  );
  await delay(200);
  // Event without transaction_id (required field missing).
  await publishRaw(
    client,
    4,
    JSON.stringify({ v: 1, id: sessionId(4), ts: nowIso(), event: 'started' }),
    'intentional missing transaction_id field'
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
    console.error(`Unknown scenario: ${SCENARIO}. Options: ${Object.keys(SCENARIOS).join(', ')}`);
    process.exit(1);
  }

  log(`Connecting to the LOCAL test broker: ${BROKER_URL}`);
  const client = mqtt.connect(BROKER_URL, { protocolVersion: 4 });

  client.on('connect', async () => {
    log(`Connected. Running scenario: ${SCENARIO}`);
    try {
      await runner(client);
    } catch (err) {
      console.error('[SIMULATOR] Error publishing simulated events:', err.message);
    } finally {
      client.end();
      log('Simulation finished.');
    }
  });

  client.on('error', (err) => {
    console.error('[SIMULATOR] Connection error:', err.message);
    process.exit(1);
  });
}

main();
