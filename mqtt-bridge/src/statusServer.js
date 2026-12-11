// Minimal HTTP server, ONLY for Docker's internal network (not published to the host in docker-compose).
// Exposes the real MQTT connection state for the Integration Monitor. Requires no authentication
// of its own because it's not reachable from outside the `ev-network`; user-facing access control
// lives in the backend (the only service exposed to the host, which validates the admin token).
// POST /internal/publish-user-event publishes a confirmed user_event on THIS service's single MQTT
// connection (as `ui`), so the app uses one broker connection for everything (Jorit, 2026-12-11).
// It requires X-Internal-Token and USER_EVENTS_REAL_PUBLISH_ENABLED=true.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const config = require('./config');
const logger = require('./logger');
const { getState } = require('./state');

const USER_EVENT_TOPIC_REGEX = /^bluebird\/([a-z0-9]+)\/user_events\/ui\/([a-z0-9]+)_cs_c(\d+)_ui_event$/;
const MAX_BODY_BYTES = 16 * 1024;

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function tokenMatches(provided) {
  if (!config.internalServiceToken || typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(config.internalServiceToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function handlePublish(req, res, client) {
  if (!config.userEventsPublishEnabled) {
    sendJson(res, 403, { error: 'user_events publication disabled (USER_EVENTS_REAL_PUBLISH_ENABLED != "true")' });
    return;
  }
  if (!tokenMatches(req.headers['x-internal-token'])) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }

  let raw = '';
  let tooLarge = false;
  req.on('data', (chunk) => {
    raw += chunk;
    if (raw.length > MAX_BODY_BYTES) tooLarge = true;
  });
  req.on('end', () => {
    if (tooLarge) return sendJson(res, 413, { error: 'payload_too_large' });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }
    const { topic, payload } = body || {};
    const match = typeof topic === 'string' ? topic.match(USER_EVENT_TOPIC_REGEX) : null;
    if (!match || match[1] !== match[2] || !payload || typeof payload !== 'object') {
      return sendJson(res, 400, { error: 'invalid_topic_or_payload' });
    }
    if (payload.id !== topic.split('/').pop()) {
      return sendJson(res, 400, { error: 'payload_id_does_not_match_topic' });
    }
    if (!client.connected) {
      return sendJson(res, 503, { error: 'mqtt_not_connected' });
    }
    // QoS 1: the callback fires after the broker's PUBACK.
    client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
      if (err) {
        logger.error('Failed to publish user_event', { topic, error: err.message });
        return sendJson(res, 502, { error: 'publish_failed' });
      }
      logger.info('user_event published on the shared MQTT connection', { topic, transactionId: payload.transaction_id });
      sendJson(res, 200, { published: true, topic });
    });
  });
}

function createStatusServer(client) {
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/internal/publish-user-event') {
      handlePublish(req, res, client);
      return;
    }
    if (req.method !== 'GET' || req.url !== '/status') {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    const healthy = fs.existsSync(config.healthFile);
    sendJson(res, 200, { service: 'mqtt-bridge', healthy, userEventsPublishEnabled: config.userEventsPublishEnabled, ...getState() });
  });

  const port = Number(process.env.STATUS_PORT || 8081);
  server.listen(port, '0.0.0.0');
  return server;
}

module.exports = { createStatusServer };
