// Servidor HTTP interno de ocpp-consumer (solo red Docker `ev-network`, nunca publicado al host).
// Expone: estado real, confirmación controlada de vínculos, publicación local de user_events
// pendientes, y los controles de demo (publicación exclusiva a mosquitto-local).
//
// El control de acceso de cara al usuario final vive en el backend (único servicio expuesto al
// host); este servidor solo es alcanzable desde otros contenedores de la misma red interna.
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
      if (raw.length > 1_000_000) req.destroy(); // límite defensivo simple
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('JSON inválido en el cuerpo de la petición'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// Consulta el estado real de mqtt-bridge para verificar que NO está conectado al sandbox real
// antes de permitir cualquier acción de demo (defensa adicional, además de la de publisher.js).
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
          sendJson(res, 400, { error: 'transactionId y confirmedBy (no vacío) son obligatorios' });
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
          sendJson(res, 403, { error: 'Controles de demo deshabilitados en este entorno' });
          return;
        }
        const bridgeStatus = await fetchMqttBridgeStatus();
        if (!bridgeStatus || bridgeStatus.mode !== 'local') {
          sendJson(res, 409, {
            error: 'mqtt-bridge no está en modo local; la demo no puede ejecutarse mientras esté conectado al sandbox real',
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await publishDemoEvent(body);
        sendJson(res, 200, result);
        return;
      }      sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      logger.error('Error en adminServer', { error: err.message, url: req.url });
      sendJson(res, 400, { error: err.message });
    }
  });

  server.listen(config.adminPort, '0.0.0.0', () => {
    logger.info('Servidor de administración interno escuchando', { port: config.adminPort });
  });

  return server;
}

module.exports = { createAdminServer };
