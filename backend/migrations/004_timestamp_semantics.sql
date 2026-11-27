-- Migration 004: fixes timestamp semantics (finding from the final audit).
--
-- Problem detected: the `survey_started_at` column was being used to store the moment of the
-- QR SCAN, but Jorit's contract requires that `ts` in `user_events` be the REAL moment the
-- driver SUBMITTED the survey (later than the scan, and provided by the server,
-- not by the client). This migration separates both concepts without losing any existing data:
--   - `qr_scanned_at`   = moment of the QR scan (already stored under a different name).
--   - `survey_submitted_at` = real moment the survey was submitted (NEW, set by the server).
--
-- Idempotent and non-destructive: uses RENAME only if applicable, or creates the column if missing.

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

SELECT 'Migration 004_timestamp_semantics applied successfully' AS message;
