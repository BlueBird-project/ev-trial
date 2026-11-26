// Lectura (solo lectura) de plantillas y asociaciones evento->plantilla. La escritura/CRUD vive en
// el backend (Express + MySQL); este servicio solo necesita consultar qué plantilla corresponde a
// un evento real para poder enviarla, y cargar una plantilla por id para envíos manuales de prueba.
const pool = require('./db');

// Devuelve la plantilla activa para un evento OCPP, o null si no hay ninguna asociación activa
// (en cuyo caso el evento se registra pero NO se envía ningún correo; ver consumer.js).
async function findActiveTemplateForEvent(eventType, issueCode) {
  const [rows] = await pool.query(
    `SELECT t.id, t.subject, t.body_html, t.body_text
     FROM email_event_mappings m
     JOIN email_templates t ON t.id = m.template_id
     WHERE m.event_type = ? AND m.is_active = TRUE
       AND (m.issue_code = ? OR (m.issue_code IS NULL AND ? IS NULL))
     LIMIT 1`,
    [eventType, issueCode || null, issueCode || null]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function getTemplateById(templateId) {
  const [rows] = await pool.query(`SELECT id, subject, body_html, body_text FROM email_templates WHERE id = ?`, [templateId]);
  return rows.length > 0 ? rows[0] : null;
}

module.exports = { findActiveTemplateForEvent, getTemplateById };
