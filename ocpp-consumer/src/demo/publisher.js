// DEMO OCPP event publisher, exclusively to the LOCAL test MQTT broker.
// Reuses exactly the same topic/format as the real EWH contract, but:
//  - Adds `demo_marker`/`demo_run_id` (non-contractual fields, ignored by the mqtt-bridge
//    validator) so this demo's data can later be identified and cleaned up EXCLUSIVELY.
//  - Uses a transaction_id range reserved for demo (900000000-999999999) that never collides
//    with real sandbox IDs.
//  - Has a structural safeguard that REJECTS publishing if the configured URL points to the real sandbox.
const mqtt = require('mqtt');
const logger = require('../logger');
const pool = require('../db');
const { localMqttUrl, SANDBOX_HOST, demoControlsEnabled } = require('./config');

const TOPIC_PREFIX = 'bluebird';
const DEMO_TX_MIN = 900000000;
const DEMO_TX_MAX = 999999999;
const VALID_EVENTS = ['started', 'stopped', 'issue'];

// Remembers the last payload published per site+connector, so the exact same message
// (same ts/transaction_id) can be "repeated" to demonstrate the pipeline's idempotency.
const lastPayloadByKey = new Map();

function keyFor(site, connectorNumber) {
  return `${site}:${connectorNumber}`;
}

function assertLocalOnly(url) {
  const host = new URL(url.replace('mqtt://', 'http://').replace('mqtts://', 'https://')).hostname;
  if (host === SANDBOX_HOST) {
    throw new Error(`Demo publication rejected: '${url}' points to the real EWH sandbox. Forbidden.`);
  }
  return host;
}

function randomDemoTransactionId() {
  return DEMO_TX_MIN + Math.floor(Math.random() * (DEMO_TX_MAX - DEMO_TX_MIN));
}

// Retrieves the "in progress" demo transaction_id for a site+connector (that of its last demo
// 'started'), so that 'stopped'/'issue' continue the SAME transaction instead of inventing a new one.
async function findCurrentDemoTransactionId(site, connectorNumber) {
  const cached = lastPayloadByKey.get(keyFor(site, connectorNumber));
  if (cached) return cached.transaction_id;

  const [rows] = await pool.query(
    `SELECT raw_payload FROM ocpp_events_log
     WHERE site = ? AND connector_number = ? AND event_type = 'started' AND JSON_EXTRACT(raw_payload, '$.demo_marker') IS NOT NULL
     ORDER BY id DESC LIMIT 1`,
    [site, connectorNumber]
  );
  if (rows.length === 0) return null;
  const payload = typeof rows[0].raw_payload === 'string' ? JSON.parse(rows[0].raw_payload) : rows[0].raw_payload;
  return payload.transaction_id;
}

async function publishDemoEvent({ site, connector, eventType, repeat, demoRunId, issueCode }) {
  if (!demoControlsEnabled) {
    throw new Error('Demo controls disabled (DEMO_CONTROLS_ENABLED != "true")');
  }

  const siteCode = (site || 'plb').toLowerCase();
  const connectorNumber = Number(connector);
  if (!Number.isInteger(connectorNumber) || connectorNumber < 1) {
    throw new Error('connector must be a whole number, 1 or greater');
  }

  let payload;

  if (repeat) {
    let previous = lastPayloadByKey.get(keyFor(siteCode, connectorNumber));
    if (!previous) {
      // Empty in-memory cache (e.g. after restarting the container): the last real demo event
      // for that site+connector is recovered from the auditable history itself (ocpp_events_log).
      const [rows] = await pool.query(
        `SELECT raw_payload FROM ocpp_events_log
         WHERE site = ? AND connector_number = ? AND JSON_EXTRACT(raw_payload, '$.demo_marker') IS NOT NULL
         ORDER BY id DESC LIMIT 1`,
        [siteCode, connectorNumber]
      );
      if (rows.length > 0) {
        previous = typeof rows[0].raw_payload === 'string' ? JSON.parse(rows[0].raw_payload) : rows[0].raw_payload;
      }
    }
    if (!previous) {
      throw new Error(`There is no previous event to repeat for ${siteCode}/connector ${connectorNumber}`);
    }
    payload = previous; // EXACTLY the same object (same ts/transaction_id/event): a genuine duplicate
  } else {
    if (!VALID_EVENTS.includes(eventType)) {
      throw new Error("eventType must be 'started', 'stopped' or 'issue'");
    }

    // 'started' always opens a new transaction; 'stopped'/'issue' continue the session already started
    // on that site+connector (just like a real charger: a single transaction_id per charging session).
    let transactionId;
    if (eventType === 'started') {
      transactionId = randomDemoTransactionId();
    } else {
      transactionId = await findCurrentDemoTransactionId(siteCode, connectorNumber);
      if (!transactionId) {
        throw new Error(`No demo session started on ${siteCode}/connector ${connectorNumber}; simulate 'started' first`);
      }
    }

    payload = {
      v: 1,
      id: `${siteCode}_cs_c${connectorNumber}_session`,
      ts: new Date().toISOString(),
      event: eventType,
      transaction_id: transactionId,
      demo_marker: 'integration-monitor',
      demo_run_id: demoRunId || null,
    };
    // 'issue' (optional, real contract): incident code. Only relevant for eventType='issue';
    // allows testing the email-notifications allowlist with fictitious codes in demo mode.
    if (eventType === 'issue' && issueCode) {
      payload.issue = String(issueCode);
    }
    lastPayloadByKey.set(keyFor(siteCode, connectorNumber), payload);
  }

  const host = assertLocalOnly(localMqttUrl);
  const topic = `${TOPIC_PREFIX}/${siteCode}/charging_sessions/ocpp_manager/${siteCode}_cs_c${connectorNumber}_session`;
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

  logger.info('Demo event published on LOCAL broker (never EWH)', {
    host,
    topic,
    transactionId: payload.transaction_id,
    eventType: payload.event,
    repeated: Boolean(repeat),
  });

  return { topic, payload, host };
}

module.exports = { publishDemoEvent, assertLocalOnly, randomDemoTransactionId };
