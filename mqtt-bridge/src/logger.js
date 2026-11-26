// Logger de líneas JSON. Nunca debe recibir contraseñas ni payloads completos.
function write(level, message, meta) {
  const entry = { timestamp: new Date().toISOString(), level, message, ...(meta || {}) };
  console.log(JSON.stringify(entry));
}

module.exports = {
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
};
