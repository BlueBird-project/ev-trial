-- Migración idempotente: ingesta OCPP, correlación de encuestas y user_events.
-- Aplicable tanto a bases de datos recién inicializadas como a instancias ya en uso.
-- MySQL no soporta "ADD COLUMN IF NOT EXISTS" de forma nativa (eso es una extensión de MariaDB),
-- así que la idempotencia de columnas/índices se logra comprobando INFORMATION_SCHEMA antes de alterar.

USE ev_trial_demo;

DELIMITER $$

DROP PROCEDURE IF EXISTS _add_column_if_missing$$
CREATE PROCEDURE _add_column_if_missing(IN tbl VARCHAR(64), IN col VARCHAR(64), IN col_def VARCHAR(255))
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tbl AND COLUMN_NAME = col
  ) THEN
    SET @ddl = CONCAT('ALTER TABLE `', tbl, '` ADD COLUMN `', col, '` ', col_def);
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$

DROP PROCEDURE IF EXISTS _add_index_if_missing$$
CREATE PROCEDURE _add_index_if_missing(IN tbl VARCHAR(64), IN idx VARCHAR(64), IN idx_def VARCHAR(255))
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tbl AND INDEX_NAME = idx
  ) THEN
    SET @ddl = CONCAT('ALTER TABLE `', tbl, '` ADD INDEX `', idx, '` ', idx_def);
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$

DELIMITER ;

-- 1) charging_sessions: estado agregado por transacción OCPP (ya existente).
CALL _add_column_if_missing('charging_sessions', 'connector_number', 'TINYINT NULL');
CALL _add_column_if_missing('charging_sessions', 'raw_messages', 'JSON NULL');
CALL _add_column_if_missing('charging_sessions', 'last_event_type', "ENUM('started','stopped','issue') NULL");
CALL _add_column_if_missing('charging_sessions', 'last_event_ts', 'DATETIME NULL');
CALL _add_index_if_missing('charging_sessions', 'idx_connector_number', '(connector_number)');

-- 2) trial_sessions: timestamps reales y estado de correlación con OCPP.
CALL _add_column_if_missing('trial_sessions', 'survey_started_at', 'TIMESTAMP NULL');
CALL _add_column_if_missing('trial_sessions', 'payment_confirmed_at', 'TIMESTAMP NULL');
CALL _add_column_if_missing('trial_sessions', 'payment_mode', "ENUM('simulated','real') NOT NULL DEFAULT 'simulated'");
CALL _add_column_if_missing('trial_sessions', 'charge_link_status',
  "ENUM('none','awaiting_charge_start','suggested','ambiguous','unmatched','confirmed') NOT NULL DEFAULT 'none'");

DROP PROCEDURE IF EXISTS _add_column_if_missing;
DROP PROCEDURE IF EXISTS _add_index_if_missing;

-- 3) Historial auditable de TODOS los eventos OCPP recibidos (antes de cualquier deduplicación de negocio).
CREATE TABLE IF NOT EXISTS ocpp_events_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  session_ocpp_id VARCHAR(64) NOT NULL,
  connector_number TINYINT NULL,
  event_type ENUM('started','stopped','issue') NOT NULL,
  transaction_id VARCHAR(100) NOT NULL,
  event_ts DATETIME NOT NULL,
  schema_version INT NOT NULL,
  raw_payload JSON NOT NULL,
  received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_oel_transaction (transaction_id),
  INDEX idx_oel_connector (connector_number),
  INDEX idx_oel_event_ts (event_ts)
);

-- 4) Vínculo auditable encuesta <-> transacción OCPP. Nunca se auto-confirma (ver lógica de aplicación).
CREATE TABLE IF NOT EXISTS charging_session_links (
  id INT AUTO_INCREMENT PRIMARY KEY,
  trial_session_id VARCHAR(255) NOT NULL,
  transaction_id VARCHAR(100) NOT NULL,
  charger_number TINYINT NOT NULL,
  link_status ENUM('suggested','ambiguous','confirmed','rejected') NOT NULL DEFAULT 'suggested',
  candidate_count INT NOT NULL,
  matched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  confirmed_by VARCHAR(100) NULL,
  confirmed_at TIMESTAMP NULL,
  UNIQUE KEY uq_csl_transaction (transaction_id),
  INDEX idx_csl_trial_session (trial_session_id)
);

-- 5) Outbox de user_events (Fase 4): un único paquete por transacción, con estado de entrega.
CREATE TABLE IF NOT EXISTS user_events_outbox (
  id INT AUTO_INCREMENT PRIMARY KEY,
  transaction_id VARCHAR(100) NOT NULL,
  connector_session_id VARCHAR(64) NOT NULL,
  payload JSON NOT NULL,
  status ENUM('pending','published_local','published_sandbox','failed') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  published_at TIMESTAMP NULL,
  UNIQUE KEY uq_ueo_transaction (transaction_id)
);

-- 6) Contacto opcional del conductor, separado de los eventos OCPP (datos personales aparte).
CREATE TABLE IF NOT EXISTS driver_contacts (
  trial_session_id VARCHAR(255) NOT NULL PRIMARY KEY,
  email VARCHAR(255) NULL,
  consent_given_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 7) Outbox de notificaciones al conductor, deduplicado por transacción+tipo.
CREATE TABLE IF NOT EXISTS driver_notifications_outbox (
  id INT AUTO_INCREMENT PRIMARY KEY,
  transaction_id VARCHAR(100) NOT NULL,
  notification_type ENUM('session_started','session_stopped','session_issue') NOT NULL,
  status ENUM('pending','sent','skipped_no_email','failed') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMP NULL,
  UNIQUE KEY uq_dno_transaction_type (transaction_id, notification_type)
);

SELECT 'Migración 001_ocpp_integration aplicada correctamente' AS message;
