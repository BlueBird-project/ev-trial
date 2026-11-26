-- Migración 002: refinamiento del modelo de correlación encuesta <-> transacción OCPP.
-- Motivo: para el caso "ambiguous" NO se debe elegir arbitrariamente un candidato como principal
-- (eso reintroduciría el riesgo de asociación incorrecta que esta fase busca evitar).
-- Por eso trial_session_id pasa a ser opcional en charging_session_links, y se registra
-- la lista completa de candidatos en una tabla aparte para revisión/confirmación manual.

USE ev_trial_demo;

ALTER TABLE charging_session_links
  MODIFY COLUMN trial_session_id VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS charging_session_link_candidates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  transaction_id VARCHAR(100) NOT NULL,
  trial_session_id VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cslc_transaction_trial (transaction_id, trial_session_id)
);

SELECT 'Migración 002_ocpp_correlation_fix aplicada correctamente' AS message;
