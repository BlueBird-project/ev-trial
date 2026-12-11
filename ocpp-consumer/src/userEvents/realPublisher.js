// AUTOMATIC publisher of `user_events` to EWH's REAL broker (Phase 1, Jorit 2026-12-09 meeting).
//
// Rules this file enforces:
//  - NEVER publishes a user_event whose underlying association is not 'confirmed' (enqueueUserEvent
//    is only ever called from admin/confirmLink.js, i.e. after an explicit manual confirmation —
//    this module only drains what is already in the outbox, it never decides what goes in).
//  - Disabled by default (USER_EVENTS_REAL_PUBLISH_ENABLED must be explicitly 'true'): opening a
//    connection to the real EWH broker, even just to publish, must be an explicit, approved step.
//  - Safe retries: anything that fails to publish is marked 'failed' and is retried on the next
//    sweep (getDeliverableUserEvents already selects both 'pending' and 'failed' rows) — it is
//    never dropped silently.
//  - Duplicate-handling: a transaction can only ever have ONE outbox row (UNIQUE KEY on
//    transaction_id, enforced by enqueueUserEvent in outbox.js); re-publishing the same row after a
//    reconnect is idempotent at EWH's side because the payload is byte-for-byte identical (QoS 1,
//    not QoS 2, so at-least-once delivery is accepted here deliberately).
//  - Single MQTT connection (Jorit, 2026-12-11): this service holds NO broker credentials and opens
//    NO MQTT connection; it hands each event to mqtt-bridge, which publishes it on its one `ui`
//    connection (the same one that subscribes to all sites' charging_sessions).
const http = require('http');
const logger = require('../logger');
const config = require('./publisherConfig');
const { topicForUserEvent } = require('./builder');
const { validateUserEvent, SESSION_ID_REGEX } = require('./schema');
const { getDeliverableUserEvents, markDelivery } = require('./outbox');

let sweepTimer = null;
let sweeping = false;

function siteAndConnectorFromId(id) {
  const match = typeof id === 'string' ? id.match(SESSION_ID_REGEX) : null;
  if (!match) return null;
  return { site: match[1], connectorNumber: Number(match[2]) };
}

// POSTs { topic, payload } to mqtt-bridge; resolves { ok, status, error }.
function publishViaBridge(topic, payload) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify({ topic, payload }));
    const url = new URL(config.bridgePublishUrl);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
          'X-Internal-Token': config.internalServiceToken || '',
        },
        timeout: 20000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(raw);
          } catch {
            body = null;
          }
          resolve({ ok: res.statusCode === 200, status: res.statusCode, error: body?.error });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => resolve({ ok: false, status: 0, error: err.message }));
    req.end(data);
  });
}

async function publishOne(row) {
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  const validation = validateUserEvent(payload);
  if (!validation.valid) {
    logger.error('Stored payload invalid; not publishing', { id: row.id, reason: validation.reason });
    await markDelivery(row.id, 'failed');
    return;
  }

  const identity = siteAndConnectorFromId(payload.id);
  if (!identity) {
    logger.error('Could not derive site/connector from payload id; not publishing', { id: row.id, payloadId: payload.id });
    await markDelivery(row.id, 'failed');
    return;
  }

  const topic = topicForUserEvent(identity.site, identity.connectorNumber);
  const result = await publishViaBridge(topic, payload);
  if (!result.ok) {
    logger.error('Failed to publish user_event via mqtt-bridge; will retry on next sweep', {
      id: row.id,
      transactionId: row.transaction_id,
      status: result.status,
      error: result.error,
    });
    await markDelivery(row.id, 'failed');
    return;
  }
  logger.info('user_event published via mqtt-bridge (shared `ui` connection)', {
    id: row.id,
    topic,
    transactionId: row.transaction_id,
  });
  await markDelivery(row.id, 'published_sandbox');
}

async function sweepOutbox() {
  if (!config.realPublishEnabled || sweeping) return;
  sweeping = true;
  try {
    const pending = await getDeliverableUserEvents();
    for (const row of pending) {
      await publishOne(row);
    }
  } catch (err) {
    logger.error('Error sweeping the user_events outbox for real publication', { error: err.message });
  } finally {
    sweeping = false;
  }
}

// Called right after a link is confirmed and its user_event enqueued (admin/confirmLink.js), so
// eligible events are released as soon as possible instead of waiting for the next periodic sweep.
// Never throws: if publishing is disabled or the broker is unreachable, the event just stays
// 'pending' and the periodic sweep (or the next confirmation) will pick it up later.
async function triggerPublishAfterConfirm() {
  if (!config.realPublishEnabled) return;
  try {
    await sweepOutbox();
  } catch (err) {
    logger.error('Error triggering immediate user_events publication after confirmation', { error: err.message });
  }
}

// Starts the periodic outbox sweep. Safe to call unconditionally at service startup: it is a no-op
// unless USER_EVENTS_REAL_PUBLISH_ENABLED=true.
function startRealPublisher() {
  if (!config.realPublishEnabled) {
    logger.info('Automatic real user_events publication is disabled (USER_EVENTS_REAL_PUBLISH_ENABLED != "true")');
    return;
  }
  logger.info('user_events publication enabled via mqtt-bridge (single shared MQTT connection)', { url: config.bridgePublishUrl });
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = setInterval(sweepOutbox, config.realPublishIntervalMs);
  sweepOutbox();
}

module.exports = { startRealPublisher, triggerPublishAfterConfirm };
