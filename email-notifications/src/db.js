const mysql = require('mysql2/promise');
const config = require('./config');

// Uso exclusivo de lectura (consultar charging_session_links/charging_sessions, nunca email) más
// la escritura de metadatos NO personales en driver_notifications_outbox (transaction_id/tipo/estado).
const pool = mysql.createPool({
  host: config.db.host,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: 5,
});

module.exports = pool;
