-- Migración 008: aclarar la confusión entre el hash público del QR y el identificador técnico OCPP
-- (hallazgo 26/11/2026, revisión previa a publicar Charger Management).
--
-- Hallazgo: `chargers.ocpp_charge_point_id` sugería (por su nombre) que era un identificador técnico
-- usado para correlacionar eventos OCPP reales. NO lo es: el contrato MQTT confirmado por Jorit
-- (docs/CONTRACTS.md) no incluye ningún campo de punto de carga/estación en el payload — solo
-- `id: "plb_cs_c<1-4>_session"` (conector global) y `transaction_id`. La correlación real
-- (ocpp-consumer/src/correlation.js) usa EXCLUSIVAMENTE `connector_number`
-- (= charger_connectors.connector_number = trial_sessions.charger_number), nunca este campo.
--
-- Esta columna se renombra a `ocpp_charge_point_label` para dejar claro que es una etiqueta
-- administrativa/documentacional libre (p. ej. para anotar el identificador que algún día aporte
-- EWH), no una clave técnica de correlación. No se usa en ningún JOIN ni WHERE de correlación antes
-- ni después de este cambio. Ningún dato se pierde: es un RENAME, no un borrado.
USE ev_trial_demo;

ALTER TABLE chargers CHANGE COLUMN ocpp_charge_point_id ocpp_charge_point_label VARCHAR(255) NULL;

SELECT 'Migración 008_clarify_ocpp_identifiers aplicada correctamente (columna renombrada, sin pérdida de datos)' AS message;
