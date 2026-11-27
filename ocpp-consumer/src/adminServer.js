// Internal HTTP server of ocpp-consumer (only on the Docker `ev-network`, never published to the host).
// Exposes: real status, controlled confirmation of links, local publication of pending
// user_events, and the demo controls (publishing exclusively to mosquitto-local).
//
// Access control facing the end user lives in the backend (the only service exposed to the
// host); this server is only reachable from other containers on the same internal network.
const http = require('http');
const fs = require('fs');
const config = require('./config');
const logger = require('./logger');
const state = require('./state');
const { confirmLink } = require('./admin/confirmLink');
const { publishPendingUserEvents } = require('./userEvents/publishPending');
const { publishDemoEvent } = require('./demo/publisher');
const { demoControlsEnabled } = require('./demo/config');

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) req.destroy(); // simple defensive limit
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON in request body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// Queries the real mqtt-bridge status to verify it is NOT connected to the real sandbox
// before allowing any demo action (extra defense, in addition to the one in publisher.js).
function fetchMqttBridgeStatus() {
  return new Promise((resolve) => {
    const req = http.get(config.mqttBridgeStatusUrl, { timeout: 3000 }, (res) => {
      let raw = '';
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          resolve(null);
        }
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

function createAdminServer() {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/status') {
        const healthy = fs.existsSync(config.healthFile);
        sendJson(res, 200, { service: 'ocpp-consumer', healthy, demoControlsEnabled, ...state.getState() });
        return;
      }

      if (req.method === 'POST' && req.url === '/admin/confirm-link') {
        const body = await readJsonBody(req);
        if (!body.transactionId || !body.confirmedBy || typeof body.confirmedBy !== 'string' || !body.confirmedBy.trim()) {
          sendJson(res, 400, { error: 'transactionId and confirmedBy (non-empty) are required' });
          return;
        }
        const result = await confirmLink({
          transactionId: body.transactionId,
          confirmedBy: body.confirmedBy.trim(),
          trialSessionArg: body.trialSessionId,
        });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && req.url === '/admin/publish-pending') {
        await publishPendingUserEvents();
        sendJson(res, 200, { status: 'done' });
        return;
      }

      if (req.method === 'POST' && req.url === '/admin/demo/simulate') {
        if (!demoControlsEnabled) {
          sendJson(res, 403, { error: 'Demo controls disabled in this environment' });
          return;
        }
        const bridgeStatus = await fetchMqttBridgeStatus();
        if (!bridgeStatus || bridgeStatus.mode !== 'local') {
          sendJson(res, 409, {
            error: 'mqtt-bridge is not in local mode; the demo cannot run while connected to the real sandbox',
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await publishDemoEvent(body);
        sendJson(res, 200, result);
        return;
      }      sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      logger.error('Error in adminServer', { error: err.message, url: req.url });
      sendJson(res, 400, { error: err.message });
    }
  });

  server.listen(config.adminPort, '0.0.0.0', () => {
    logger.info('Internal admin server listening', { port: config.adminPort });
  });

  return server;
}

module.exports = { createAdminServer };
