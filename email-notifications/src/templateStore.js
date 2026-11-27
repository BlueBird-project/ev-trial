// Read-only (read-only) access to templates and event->template mappings. Writing/CRUD lives in
// the backend (Express + MySQL); this service only needs to query which template corresponds to
// a real event in order to send it, and to load a template by id for manual test sends.
const pool = require('./db');

// Returns the active template for an OCPP event, or null if there is no active mapping
// (in which case the event is logged but NO email is sent; see consumer.js).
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
