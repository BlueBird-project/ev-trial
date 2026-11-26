-- Migración 004: corrige la semántica de timestamps (hallazgo de la auditoría final).
--
-- Problema detectado: la columna `survey_started_at` se estaba usando para almacenar el momento
-- del ESCANEO del QR, pero el contrato de Jorit exige que `ts` en `user_events` sea el momento
-- REAL en que el conductor ENVIÓ la encuesta (posterior al escaneo, y aportado por el servidor,
-- no por el cliente). Esta migración separa ambos conceptos sin perder ningún dato existente:
--   - `qr_scanned_at`   = momento del escaneo del QR (ya se guardaba con otro nombre).
--   - `survey_submitted_at` = momento real de envío de la encuesta (NUEVO, fijado por el servidor).
--
-- Idempotente y no destructiva: usa RENAME solo si aplica, o crea la columna si no existe.

USE ev_trial_demo;

DELIMITER $$

DROP PROCEDURE IF EXISTS _fix_timestamp_columns$$
CREATE PROCEDURE _fix_timestamp_columns()
BEGIN
  DECLARE has_qr_scanned_at INT DEFAULT 0;
  DECLARE has_survey_started_at INT DEFAULT 0;
  DECLARE has_survey_submitted_at INT DEFAULT 0;

  SELECT COUNT(*) INTO has_qr_scanned_at FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trial_sessions' AND COLUMN_NAME = 'qr_scanned_at';
  SELECT COUNT(*) INTO has_survey_started_at FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trial_sessions' AND COLUMN_NAME = 'survey_started_at';
  SELECT COUNT(*) INTO has_survey_submitted_at FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trial_sessions' AND COLUMN_NAME = 'survey_submitted_at';

  IF has_qr_scanned_at = 0 AND has_survey_started_at = 1 THEN
    ALTER TABLE trial_sessions RENAME COLUMN survey_started_at TO qr_scanned_at;
  ELSEIF has_qr_scanned_at = 0 AND has_survey_started_at = 0 THEN
    ALTER TABLE trial_sessions ADD COLUMN qr_scanned_at TIMESTAMP NULL;
  END IF;

  IF has_survey_submitted_at = 0 THEN
    ALTER TABLE trial_sessions ADD COLUMN survey_submitted_at TIMESTAMP NULL;
  END IF;
END$$

DELIMITER ;

CALL _fix_timestamp_columns();
DROP PROCEDURE IF EXISTS _fix_timestamp_columns;

SELECT 'Migración 004_timestamp_semantics aplicada correctamente' AS message;
