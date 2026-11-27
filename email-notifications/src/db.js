const mysql = require('mysql2/promise');
const config = require('./config');

// Read-only use (query charging_session_links/charging_sessions, never email) plus
// writing NON-personal metadata to driver_notifications_outbox (transaction_id/type/status).
const pool = mysql.createPool({
  host: config.db.host,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: 5,
});

module.exports = pool;
