// DEPRECATED (2026-11-25): the issue code allowlist has been replaced by the Event Mappings
// system (email_event_mappings in MySQL): an 'issue' code now only generates an email if it has
// an ACTIVE association with a template. No live code imports this file anymore.
//
// Allowlist of issue codes enabled to generate a notification to the driver.
// EMPTY by default: Jorit/Mona still need to confirm the final codes (see
// docs/PENDING_DECISIONS.md). Fake test codes are only enabled explicitly in
// local environments (ISSUE_TEST_CODES_ENABLED=true), never against sandbox/production.
const config = require('./config');

const TEST_CODES = ['TEST_CONNECTOR_FAULT', 'TEST_OVERHEAT_WARNING'];

function isIssueCodeEnabled(code) {
  if (!code) return false;
  if (config.issueCodeAllowlist.includes(code)) return true;
  if (config.issueTestCodesEnabled && TEST_CODES.includes(code)) return true;
  return false;
}

module.exports = { isIssueCodeEnabled, TEST_CODES };
