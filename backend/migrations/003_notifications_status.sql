-- Migration 003: distinguish, in the notifications outbox, between "no confirmed link" and "no contact email".
USE ev_trial_demo;

ALTER TABLE driver_notifications_outbox
  MODIFY COLUMN status ENUM('pending','sent','skipped_no_email','skipped_no_link','failed') NOT NULL DEFAULT 'pending';

SELECT 'Migration 003_notifications_status applied successfully' AS message;
