-- Migration 006: editable email templates + event->template mappings (PHASE 1-2, Eduardo's request 2026-11-25).
-- IMPORTANT (Eduardo's decision): this migration NEVER activates real mappings. The sample
-- templates are inserted as inert content (they do not send anything on their own); the
-- email_event_mappings table is ALWAYS created EMPTY. Activating a mapping requires an explicit
-- action from the UI (Event Mappings) or the "Seed demo mapping" button (only available in LOCAL DEMO).
USE ev_trial_demo;

CREATE TABLE IF NOT EXISTS email_templates (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  subject VARCHAR(500) NOT NULL,
  body_html MEDIUMTEXT NOT NULL,
  body_text MEDIUMTEXT NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- event_type + issue_code uniquely identify which notification a real OCPP event triggers.
-- issue_code is NULL for 'started'/'stopped' (only one possible mapping for each).
CREATE TABLE IF NOT EXISTS email_event_mappings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  event_type ENUM('started', 'stopped', 'issue') NOT NULL,
  issue_code VARCHAR(100) NULL,
  template_id VARCHAR(36) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  -- Clearly separates demo mappings (LOCAL DEMO only) from real EWH mappings.
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_eem_template FOREIGN KEY (template_id) REFERENCES email_templates(id) ON DELETE RESTRICT,
  UNIQUE KEY uq_eem_event_code (event_type, issue_code)
);

-- Sample templates (inert: no mapping activates them yet). Available variables:
-- {{connector_id}}, {{transaction_id}}, {{event_code}}, {{timestamp}}.
INSERT INTO email_templates (id, name, subject, body_html, body_text, is_demo)
SELECT * FROM (SELECT
  'f0e1d2c3-0001-4000-8000-000000000001' AS id,
  'Welcome (demo)' AS name,
  'BlueBird EV Trial: Ladevorgang gestartet / Charging started' AS subject,
  '<h2>Ihre Ladesitzung hat begonnen</h2><p>Ihre Ladesitzung am Ladepunkt {{connector_id}} hat begonnen (Transaktion {{transaction_id}}, {{timestamp}}).</p><hr/><h2>Your charging session has started</h2><p>Your charging session at connector {{connector_id}} has started (transaction {{transaction_id}}, {{timestamp}}).</p>' AS body_html,
  'Ihre Ladesitzung am Ladepunkt {{connector_id}} hat begonnen.\n\nYour charging session at connector {{connector_id}} has started.' AS body_text,
  TRUE AS is_demo
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM email_templates WHERE id = 'f0e1d2c3-0001-4000-8000-000000000001');

INSERT INTO email_templates (id, name, subject, body_html, body_text, is_demo)
SELECT * FROM (SELECT
  'f0e1d2c3-0002-4000-8000-000000000002' AS id,
  'Finished (demo)' AS name,
  'BlueBird EV Trial: Ladevorgang abgeschlossen / Charging finished' AS subject,
  '<h2>Ihre Ladesitzung ist abgeschlossen</h2><p>Ihre Ladesitzung am Ladepunkt {{connector_id}} ist abgeschlossen (Transaktion {{transaction_id}}, {{timestamp}}).</p><hr/><h2>Your charging session has finished</h2><p>Your charging session at connector {{connector_id}} has finished (transaction {{transaction_id}}, {{timestamp}}).</p>' AS body_html,
  'Ihre Ladesitzung am Ladepunkt {{connector_id}} ist abgeschlossen.\n\nYour charging session at connector {{connector_id}} has finished.' AS body_text,
  TRUE AS is_demo
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM email_templates WHERE id = 'f0e1d2c3-0002-4000-8000-000000000002');

SELECT 'Migration 006_email_templates applied successfully (email_event_mappings empty by design)' AS message;
