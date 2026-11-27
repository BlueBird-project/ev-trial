// Minimal HTTP server, ONLY for Docker's internal network (not published to the host in docker-compose).
// Exposes the real MQTT connection state for the Integration Monitor. Requires no authentication
// of its own because it's not reachable from outside the `ev-network`; user-facing access control
// lives in the backend (the only service exposed to the host, which validates the admin token).
const http = require('http');
const fs = require('fs');
const config = require('./config');
const { getState } = require('./state');

function createStatusServer() {
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/status') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    const healthy = fs.existsSync(config.healthFile);
    const body = JSON.stringify({ service: 'mqtt-bridge', healthy, ...getState() });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(body);
  });

  const port = Number(process.env.STATUS_PORT || 8081);
  server.listen(port, '0.0.0.0');
  return server;
}

module.exports = { createStatusServer };
