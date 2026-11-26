// Renderizador de plantillas: ÚNICA implementación de sustitución de variables, usada tanto para
// la vista previa en el panel de administración como para el envío real. Variables soportadas:
// {{connector_id}}, {{transaction_id}}, {{event_code}}, {{timestamp}}. Sustitución segura: el valor
// se escapa como texto HTML antes de insertarse (nunca se interpreta como marcado ni se ejecuta).
const ALLOWED_VARIABLES = ['connector_id', 'transaction_id', 'event_code', 'timestamp'];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderVariables(text, variables) {
  if (!text) return text;
  return String(text).replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (match, name) => {
    if (!ALLOWED_VARIABLES.includes(name)) return match; // variable desconocida: se deja tal cual
    return escapeHtml(variables[name]);
  });
}

function renderTemplate({ subject, bodyHtml, bodyText, variables }) {
  const vars = variables || {};
  return {
    subject: renderVariables(subject, vars),
    html: renderVariables(bodyHtml, vars),
    text: bodyText ? renderVariables(bodyText, vars) : undefined,
  };
}

module.exports = { renderTemplate, ALLOWED_VARIABLES };
