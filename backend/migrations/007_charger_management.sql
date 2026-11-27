-- Migration 007: dynamic hotel/charger/connector management + public QR identifiers
-- (Eduardo/Jorit's request 2026-11-26). Goal: Jorit can add new hotels and chargers
-- from the admin panel, without touching code or rebuilding Docker.
--
-- Important: a "charger" (physical unit, with its own public hash /bluebird/:hash) is NOT the
-- same as an "OCPP connector" (connector_number, 1-4 in the current EWH sandbox — see
-- mqtt-bridge/src/validator.js: the topic only allows plb_cs_c[1-4]_session). A charger can
-- have one or several connectors; charger_connectors.connector_number is the same value already
-- used by charging_sessions.connector_number / ocpp_events_log.connector_number / trial_sessions.charger_number
-- (no existing table or correlation logic is modified: this migration only adds a new
-- management/QR layer on top of the same connector_number as always).
--
-- Cleanup 2026-11-27 (verified against the official BlueBird D7.3 documentation, October 2026,
-- BC7-EWH section): the documented establishments are "Hotel Prinz-Luitpold-Bad" and
-- "Jugendausbildungsstätte Hindelang (JuBi)". This migration ONLY seeds the former (as
-- "Prinz Luitpoldbad (demo)" + charger-1..4, see below) — JuBi and any other establishment
-- will be configured from the admin panel once Jorit confirms which one will be used, never automatically here.
-- Three test hotels created ad-hoc during test sessions ("Integration Test Hotel A/B", "Test Hotel
-- E2E") were removed manually (outside this migration, directly in MySQL): they were not part of
-- any migration, so a clean install never recreates them; no code change is needed to prevent it.
USE ev_trial_demo;

CREATE TABLE IF NOT EXISTS hotels (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chargers (
  id VARCHAR(36) PRIMARY KEY,
  hotel_id VARCHAR(36) NOT NULL,
  name VARCHAR(255) NOT NULL,
  -- Random public identifier used in /bluebird/:public_hash. It is NOT a password nor
  -- a substitute for any administrative access control (see backend/src/chargerRoutes.ts).
  public_hash VARCHAR(32) NOT NULL UNIQUE,
  -- Documentation/future use: the current EWH sandbox does not distinguish chargePointId, only connector_number.
  ocpp_charge_point_id VARCHAR(255) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  -- Archived = alternative to irreversible deletion once historical references already exist.
  archived_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_charger_hotel FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE RESTRICT,
  INDEX idx_chargers_hotel (hotel_id)
);

CREATE TABLE IF NOT EXISTS charger_connectors (
  id INT AUTO_INCREMENT PRIMARY KEY,
  charger_id VARCHAR(36) NOT NULL,
  -- Same value as charging_sessions.connector_number / trial_sessions.charger_number (global,
  -- does not reset per charger): it is the real connector number of the EWH OCPP sandbox.
  connector_number TINYINT NOT NULL,
  label VARCHAR(100) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_connector_charger FOREIGN KEY (charger_id) REFERENCES chargers(id) ON DELETE CASCADE,
  UNIQUE KEY uq_charger_connector (charger_id, connector_number)
);

-- Demo data: preserves the already existing behavior of /qr/charger-1..4 (NOT
-- lost or touched); it also gives them equivalent public /bluebird/:hash identifiers to
-- be able to test the new flow without inventing new chargers. Fixed hashes (not regenerated on
-- each startup): generated once with crypto.randomBytes offline.
INSERT INTO hotels (id, name, is_demo)
SELECT * FROM (SELECT 'a1b2c3d4-0001-4000-8000-000000000001' AS id, 'Prinz Luitpoldbad (demo)' AS name, TRUE AS is_demo) AS seed
WHERE NOT EXISTS (SELECT 1 FROM hotels WHERE id = 'a1b2c3d4-0001-4000-8000-000000000001');

INSERT INTO chargers (id, hotel_id, name, public_hash, ocpp_charge_point_id, is_active, is_demo)
SELECT * FROM (SELECT 'b2c3d4e5-0001-4000-8000-000000000001' AS id, 'a1b2c3d4-0001-4000-8000-000000000001' AS hotel_id, 'Charger 1 (demo)' AS name, 'demo1chg01c1' AS public_hash, 'charger-1' AS ocpp_charge_point_id, TRUE AS is_active, TRUE AS is_demo) AS seed
WHERE NOT EXISTS (SELECT 1 FROM chargers WHERE id = 'b2c3d4e5-0001-4000-8000-000000000001');

INSERT INTO chargers (id, hotel_id, name, public_hash, ocpp_charge_point_id, is_active, is_demo)
SELECT * FROM (SELECT 'b2c3d4e5-0002-4000-8000-000000000002' AS id, 'a1b2c3d4-0001-4000-8000-000000000001' AS hotel_id, 'Charger 2 (demo)' AS name, 'demo1chg02c2' AS public_hash, 'charger-2' AS ocpp_charge_point_id, TRUE AS is_active, TRUE AS is_demo) AS seed
WHERE NOT EXISTS (SELECT 1 FROM chargers WHERE id = 'b2c3d4e5-0002-4000-8000-000000000002');

INSERT INTO chargers (id, hotel_id, name, public_hash, ocpp_charge_point_id, is_active, is_demo)
SELECT * FROM (SELECT 'b2c3d4e5-0003-4000-8000-000000000003' AS id, 'a1b2c3d4-0001-4000-8000-000000000001' AS hotel_id, 'Charger 3 (demo)' AS name, 'demo1chg03c3' AS public_hash, 'charger-3' AS ocpp_charge_point_id, TRUE AS is_active, TRUE AS is_demo) AS seed
WHERE NOT EXISTS (SELECT 1 FROM chargers WHERE id = 'b2c3d4e5-0003-4000-8000-000000000003');

INSERT INTO chargers (id, hotel_id, name, public_hash, ocpp_charge_point_id, is_active, is_demo)
SELECT * FROM (SELECT 'b2c3d4e5-0004-4000-8000-000000000004' AS id, 'a1b2c3d4-0001-4000-8000-000000000001' AS hotel_id, 'Charger 4 (demo)' AS name, 'demo1chg04c4' AS public_hash, 'charger-4' AS ocpp_charge_point_id, TRUE AS is_active, TRUE AS is_demo) AS seed
WHERE NOT EXISTS (SELECT 1 FROM chargers WHERE id = 'b2c3d4e5-0004-4000-8000-000000000004');

INSERT INTO charger_connectors (charger_id, connector_number, label, is_active)
SELECT * FROM (SELECT 'b2c3d4e5-0001-4000-8000-000000000001' AS charger_id, 1 AS connector_number, 'C1' AS label, TRUE AS is_active) AS seed
WHERE NOT EXISTS (SELECT 1 FROM charger_connectors WHERE charger_id = 'b2c3d4e5-0001-4000-8000-000000000001' AND connector_number = 1);

INSERT INTO charger_connectors (charger_id, connector_number, label, is_active)
SELECT * FROM (SELECT 'b2c3d4e5-0002-4000-8000-000000000002' AS charger_id, 2 AS connector_number, 'C2' AS label, TRUE AS is_active) AS seed
WHERE NOT EXISTS (SELECT 1 FROM charger_connectors WHERE charger_id = 'b2c3d4e5-0002-4000-8000-000000000002' AND connector_number = 2);

INSERT INTO charger_connectors (charger_id, connector_number, label, is_active)
SELECT * FROM (SELECT 'b2c3d4e5-0003-4000-8000-000000000003' AS charger_id, 3 AS connector_number, 'C3' AS label, TRUE AS is_active) AS seed
WHERE NOT EXISTS (SELECT 1 FROM charger_connectors WHERE charger_id = 'b2c3d4e5-0003-4000-8000-000000000003' AND connector_number = 3);

INSERT INTO charger_connectors (charger_id, connector_number, label, is_active)
SELECT * FROM (SELECT 'b2c3d4e5-0004-4000-8000-000000000004' AS charger_id, 4 AS connector_number, 'C4' AS label, TRUE AS is_active) AS seed
WHERE NOT EXISTS (SELECT 1 FROM charger_connectors WHERE charger_id = 'b2c3d4e5-0004-4000-8000-000000000004' AND connector_number = 4);

SELECT 'Migration 007_charger_management applied successfully (4 demo chargers = charger-1..4, 1 demo hotel)' AS message;
