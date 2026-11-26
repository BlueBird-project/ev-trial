-- Migración 005: soporte para el "Integration Monitor" (demo controlada, nunca contra el sandbox real).
-- Añade un marcador explícito `is_demo` para poder identificar y limpiar ÚNICAMENTE datos de demostración,
-- sin tocar jamás encuestas o transacciones reales. Idempotente y no destructiva.

USE ev_trial_demo;

DELIMITER $$

DROP PROCEDURE IF EXISTS _add_column_if_missing_005$$
CREATE PROCEDURE _add_column_if_missing_005(IN tbl VARCHAR(64), IN col VARCHAR(64), IN col_def VARCHAR(255))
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

DELIMITER ;

CALL _add_column_if_missing_005('trial_sessions', 'is_demo', 'BOOLEAN NOT NULL DEFAULT FALSE');
CALL _add_column_if_missing_005('charging_sessions', 'is_demo', 'BOOLEAN NOT NULL DEFAULT FALSE');

DROP PROCEDURE IF EXISTS _add_column_if_missing_005;

SELECT 'Migración 005_integration_monitor aplicada correctamente' AS message;
