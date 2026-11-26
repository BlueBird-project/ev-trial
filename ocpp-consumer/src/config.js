require('dotenv').config();

module.exports = {
  rabbitMqUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  ocppEventsQueue: process.env.OCPP_EVENTS_QUEUE || 'ocpp_manager_events',
  db: {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'root',
    database: process.env.DB_NAME || 'ev_trial_demo',
  },
  healthFile: process.env.OCPP_CONSUMER_HEALTH_FILE || '/tmp/ocpp-consumer-healthy',
  initialReconnectMs: Number(process.env.OCPP_CONSUMER_INITIAL_RECONNECT_MS || 1000),
  maxReconnectMs: Number(process.env.OCPP_CONSUMER_MAX_RECONNECT_MS || 30000),
  adminPort: Number(process.env.ADMIN_PORT || 8082),
  mqttBridgeStatusUrl: process.env.MQTT_BRIDGE_STATUS_URL || 'http://mqtt-bridge:8081/status',
};
