-- Migration 009: global application settings (key/value), persisted in MySQL.
-- Request (Eduardo, meeting 27/11/2026): Jorit must be able to configure the application's public
-- base URL from the admin interface, without editing docker-compose.yml or rebuilding/restarting
-- Docker. The PUBLIC_BASE_URL environment variable is still used (docker-compose.yml) as the
-- DEFAULT/fallback value that seeds this table on first run; once an administrator saves a new
-- value through the admin UI, the database value takes precedence everywhere QR codes/public URLs
-- are generated (backend/src/chargerRoutes.ts: getPublicBaseUrl()).
USE ev_trial_demo;

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  updated_by VARCHAR(100) NULL
);

-- Seeded only if missing: never overwrites a value an administrator may have already saved.
-- NOTE: this migration cannot read the PUBLIC_BASE_URL environment variable (plain SQL), so it
-- seeds the same conservative local-development default used elsewhere in this repo. The backend
-- process still prefers its own PUBLIC_BASE_URL env var as the fallback when the row is missing
-- entirely (see getPublicBaseUrl()); this INSERT just guarantees the admin UI has something to show
-- and edit immediately after a fresh install, even before the backend has started once.
INSERT INTO app_settings (setting_key, setting_value)
SELECT * FROM (SELECT 'public_base_url' AS setting_key, 'http://localhost:5173' AS setting_value) AS seed
WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE setting_key = 'public_base_url');

SELECT 'Migration 009_app_settings applied successfully' AS message;
