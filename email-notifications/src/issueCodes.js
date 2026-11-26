// DEPRECADO (25/11/2026): la allowlist de códigos de incidencia ha sido sustituida por el sistema
// de Event Mappings (email_event_mappings en MySQL): un código 'issue' solo genera correo si tiene
// una asociación ACTIVA con una plantilla. Ningún código vivo importa ya este archivo.
//
// Allowlist de códigos de incidencia habilitados para generar notificación al conductor.
// Por defecto VACÍA: Jorit/Mona todavía deben confirmar los códigos definitivos (ver
// docs/PENDING_DECISIONS.md). Los códigos de prueba ficticios solo se activan explícitamente en
// entornos locales (ISSUE_TEST_CODES_ENABLED=true), nunca contra sandbox/producción.
const config = require('./config');

const TEST_CODES = ['TEST_CONNECTOR_FAULT', 'TEST_OVERHEAT_WARNING'];

function isIssueCodeEnabled(code) {
  if (!code) return false;
  if (config.issueCodeAllowlist.includes(code)) return true;
  if (config.issueTestCodesEnabled && TEST_CODES.includes(code)) return true;
  return false;
}

module.exports = { isIssueCodeEnabled, TEST_CODES };
