-- Migración 006: plantillas de email editables + asociaciones evento->plantilla (FASE 1-2, petición Eduardo 25/11/2026).
-- IMPORTANTE (decisión de Eduardo): esta migración NUNCA activa asociaciones reales. Las plantillas
-- de ejemplo se insertan como contenido inerte (no envían nada por sí solas); la tabla
-- email_event_mappings se crea SIEMPRE VACÍA. Activar un mapeo requiere una acción explícita desde
-- la interfaz (Event Mappings) o el botón "Seed demo mapping" (solo disponible en LOCAL DEMO).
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

-- event_type + issue_code identifican de forma única qué notificación dispara un evento OCPP real.
-- issue_code es NULL para 'started'/'stopped' (un único mapeo posible para cada uno).
CREATE TABLE IF NOT EXISTS email_event_mappings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  event_type ENUM('started', 'stopped', 'issue') NOT NULL,
  issue_code VARCHAR(100) NULL,
  template_id VARCHAR(36) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  -- Separa claramente los mapeos de demostración (solo LOCAL DEMO) de los reales de EWH.
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_eem_template FOREIGN KEY (template_id) REFERENCES email_templates(id) ON DELETE RESTRICT,
  UNIQUE KEY uq_eem_event_code (event_type, issue_code)
);

-- Plantillas de ejemplo (inertes: ningún mapeo las activa todavía). Variables disponibles:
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

SELECT 'Migración 006_email_templates aplicada correctamente (email_event_mappings vacía por diseño)' AS message;
