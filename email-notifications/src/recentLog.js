// Registro reciente en memoria para el Integration Monitor (sección "Email Notifications").
// Nunca contiene direcciones de email ni contenido de los correos: solo metadatos operativos.
const MAX_ENTRIES = 50;
const entries = [];

function push(entry) {
  entries.unshift({ ...entry, timestamp: new Date().toISOString() });
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
}

function getRecent() {
  return entries;
}

module.exports = { push, getRecent };
