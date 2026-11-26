-- Migración 007: gestión dinámica de hoteles/cargadores/conectores + identificadores QR públicos
-- (petición Eduardo/Jorit 26/11/2026). Objetivo: Jorit puede añadir hoteles y cargadores nuevos
-- desde el panel admin, sin tocar código ni reconstruir Docker.
--
-- Importante: un "cargador" (unidad física, con su propio hash público /bluebird/:hash) NO es lo
-- mismo que un "conector OCPP" (connector_number, 1-4 en el sandbox actual de EWH — ver
-- mqtt-bridge/src/validator.js: el topic solo admite plb_cs_c[1-4]_session). Un cargador puede
-- tener uno o varios conectores; charger_connectors.connector_number es el mismo valor que ya
-- usan charging_sessions.connector_number / ocpp_events_log.connector_number / trial_sessions.charger_number
-- (ninguna tabla ni lógica de correlación existente se modifica: esta migración solo añade un nuevo
-- nivel de gestión/QR por encima del mismo connector_number de siempre).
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
  -- Identificador público aleatorio usado en /bluebird/:public_hash. NO es una contraseña ni
  -- sustituye ningún control de acceso administrativo (ver backend/src/chargerRoutes.ts).
  public_hash VARCHAR(32) NOT NULL UNIQUE,
  -- Documentacional/futuro: el sandbox actual de EWH no distingue chargePointId, solo connector_number.
  ocpp_charge_point_id VARCHAR(255) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  -- Archivado = alternativa al borrado irreversible cuando ya existen referencias históricas.
  archived_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_charger_hotel FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE RESTRICT,
  INDEX idx_chargers_hotel (hotel_id)
);

CREATE TABLE IF NOT EXISTS charger_connectors (
  id INT AUTO_INCREMENT PRIMARY KEY,
  charger_id VARCHAR(36) NOT NULL,
  -- Mismo valor que charging_sessions.connector_number / trial_sessions.charger_number (global,
  -- no reinicia por cargador): es el número de conector real del sandbox OCPP de EWH.
  connector_number TINYINT NOT NULL,
  label VARCHAR(100) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_connector_charger FOREIGN KEY (charger_id) REFERENCES chargers(id) ON DELETE CASCADE,
  UNIQUE KEY uq_charger_connector (charger_id, connector_number)
);

-- Datos de demostración: preserva el comportamiento ya existente de /qr/charger-1..4 (NO se
-- pierden ni se tocan); además les da identificadores públicos /bluebird/:hash equivalentes para
-- poder probar el nuevo flujo sin inventar cargadores nuevos. Hashes fijos (no se regeneran en
-- cada arranque): generados una vez con crypto.randomBytes de forma offline.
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

SELECT 'Migración 007_charger_management aplicada correctamente (4 cargadores demo = charger-1..4, 1 hotel demo)' AS message;
