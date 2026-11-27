-- Migration 002: refinement of the survey <-> OCPP transaction correlation model.
-- Reason: for the "ambiguous" case, a candidate must NOT be arbitrarily chosen as the primary one
-- (that would reintroduce the risk of incorrect association that this phase aims to avoid).
-- That is why trial_session_id becomes optional in charging_session_links, and the full list
-- of candidates is recorded in a separate table for manual review/confirmation.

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

SELECT 'Migration 002_ocpp_correlation_fix applied successfully' AS message;
