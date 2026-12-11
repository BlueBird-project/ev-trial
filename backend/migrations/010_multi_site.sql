-- Migration 010: multi-site support (Jorit, meeting 2026-12-09).
-- EWH confirmed two sites: `plb` (current, already live) and `ewh` (upcoming second site).
-- Connector numbers are unique WITHIN a site, not globally — e.g. PLB/C1 and EWH/C1 must be able
-- to coexist without colliding. This migration adds a `site` label (free VARCHAR, not an ENUM, so
-- additional sites can be added later without another migration) everywhere a connector_number is
-- used for OCPP identity/correlation, defaulting every existing row to 'plb' (the only site that
-- has ever existed so far) so no historical data changes meaning.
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

DELIMITER ;

-- `hotels.site_code`: which EWH site a hotel/location belongs to. The existing demo hotel
-- (Prinz Luitpoldbad) is explicitly backfilled to 'plb' below (not just relying on the column
-- default, in case the default ever changes).
CALL _add_column_if_missing('hotels', 'site_code', "VARCHAR(20) NOT NULL DEFAULT 'plb'");
UPDATE hotels SET site_code = 'plb' WHERE id = 'a1b2c3d4-0001-4000-8000-000000000001';

-- `trial_sessions.site`: set at survey submission time (NOT only at the simulated payment step —
-- see backend/src/server.ts), so production correlation never depends on the demo payment flow.
CALL _add_column_if_missing('trial_sessions', 'site', "VARCHAR(20) NOT NULL DEFAULT 'plb'");

-- Incoming OCPP event tables: `site` extracted from the MQTT topic/payload id by mqtt-bridge.
CALL _add_column_if_missing('ocpp_events_log', 'site', "VARCHAR(20) NOT NULL DEFAULT 'plb'");
CALL _add_column_if_missing('charging_sessions', 'site', "VARCHAR(20) NOT NULL DEFAULT 'plb'");
CALL _add_column_if_missing('charging_session_links', 'site', "VARCHAR(20) NOT NULL DEFAULT 'plb'");

DROP PROCEDURE IF EXISTS _add_column_if_missing;

SELECT 'Migration 010_multi_site applied successfully (site defaults to plb for all existing rows)' AS message;
