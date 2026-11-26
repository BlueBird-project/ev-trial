// Servidor HTTP mínimo, SOLO para la red interna de Docker (no se publica al host en docker-compose).
// Expone el estado real de la conexión MQTT para el Integration Monitor. No requiere autenticación
// propia porque no es alcanzable desde fuera de la red `ev-network`; el control de acceso de cara
// al usuario vive en el backend (único servicio expuesto al host que valida token de administrador).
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
