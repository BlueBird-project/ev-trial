-- Migration 008: clarify the confusion between the public QR hash and the technical OCPP identifier
-- (finding 2026-11-26, review prior to publishing Charger Management).
--
-- Finding: `chargers.ocpp_charge_point_id` suggested (by its name) that it was a technical identifier
-- used to correlate real OCPP events. It is NOT: the MQTT contract confirmed by Jorit
-- (docs/CONTRACTS.md) does not include any charge point/station field in the payload — only
-- `id: "plb_cs_c<1-4>_session"` (global connector) and `transaction_id`. The real correlation
-- (ocpp-consumer/src/correlation.js) uses EXCLUSIVELY `connector_number`
-- (= charger_connectors.connector_number = trial_sessions.charger_number), never this field.
--
-- This column is renamed to `ocpp_charge_point_label` to make clear that it is a free
-- administrative/documentation label (e.g. to note the identifier EWH may someday provide),
-- not a technical correlation key. It is not used in any correlation JOIN or WHERE before
-- or after this change. No data is lost: it is a RENAME, not a deletion.
USE ev_trial_demo;

ALTER TABLE chargers CHANGE COLUMN ocpp_charge_point_id ocpp_charge_point_label VARCHAR(255) NULL;

SELECT 'Migration 008_clarify_ocpp_identifiers applied successfully (column renamed, no data loss)' AS message;
