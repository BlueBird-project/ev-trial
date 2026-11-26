-- Migración 003: distinguir, en el outbox de notificaciones, entre "sin vínculo confirmado" y "sin email de contacto".
USE ev_trial_demo;

ALTER TABLE driver_notifications_outbox
  MODIFY COLUMN status ENUM('pending','sent','skipped_no_email','skipped_no_link','failed') NOT NULL DEFAULT 'pending';

SELECT 'Migración 003_notifications_status aplicada correctamente' AS message;
