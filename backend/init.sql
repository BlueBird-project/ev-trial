USE ev_trial_demo;

CREATE TABLE IF NOT EXISTS charging_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cpid VARCHAR(255),
  charger_id VARCHAR(255),
  transaction_id VARCHAR(100) UNIQUE,
  charge_point_id VARCHAR(255),
  user_id VARCHAR(100),
  start_time TIMESTAMP,
  end_time TIMESTAMP,
  duration_minutes INT,
  initial_soc INT DEFAULT 20,
  final_soc INT,
  energy_delivered_kwh DECIMAL(8,2),
  raw_messages JSON,
  status ENUM('pending', 'active', 'completed', 'failed') DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  INDEX idx_cpid (cpid),
  INDEX idx_transaction_id (transaction_id),
  INDEX idx_charge_point_id (charge_point_id),
  INDEX idx_start_time (start_time),
  INDEX idx_status (status)
);


CREATE TABLE trial_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_id VARCHAR(255) NOT NULL UNIQUE,
  charge_point_id VARCHAR(255),
  experimental_group VARCHAR(50),
  identity_type VARCHAR(50),
  user_preference VARCHAR(50),
  message_shown VARCHAR(50),
  duration_range VARCHAR(50),
  soc DECIMAL(5,2) DEFAULT NULL,
  battery_capacity DECIMAL(8,2) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  charger_number TINYINT DEFAULT NULL,
  completed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);


SELECT 'Database initialized successfully!' AS message;
