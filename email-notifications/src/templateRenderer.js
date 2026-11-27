// Template renderer: SOLE implementation of variable substitution, used both for
// the preview in the admin panel and for actual sending. Supported variables:
// {{connector_id}}, {{transaction_id}}, {{event_code}}, {{timestamp}}. Safe substitution: the value
// is escaped as HTML text before being inserted (never interpreted as markup nor executed).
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
    if (!ALLOWED_VARIABLES.includes(name)) return match; // unknown variable: left as-is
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
