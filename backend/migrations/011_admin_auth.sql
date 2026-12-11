-- Migration 011: real administrator authentication (Jorit, 2026-12-09 meeting — explicitly
-- required before deployment). Replaces the old "any token works" / "auto-login from a private
-- IP" model with a proper username+password login for the admin panel.
--
-- No default/production credentials are ever inserted by this migration: the table starts EMPTY.
-- An administrator account is only ever created by the backend's one-time bootstrap routine
-- (backend/src/auth.ts), which requires ADMIN_BOOTSTRAP_USERNAME + ADMIN_BOOTSTRAP_PASSWORD to be
-- explicitly set as environment variables/secrets, and only acts if this table is still empty —
-- it never overwrites an existing account. Passwords are always stored as bcrypt hashes, never
-- in plaintext.
USE ev_trial_demo;

CREATE TABLE IF NOT EXISTS admin_users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  last_login_at TIMESTAMP NULL
);

SELECT 'Migration 011_admin_auth applied successfully (admin_users table created, empty by design)' AS message;
