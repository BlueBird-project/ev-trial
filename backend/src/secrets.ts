import fs from 'fs';

// Reads a secret from a file (preferred, e.g. a Docker secret mounted at /run/secrets/*) or
// directly from an environment variable (local development only). Same convention used across
// the other services (mqtt-bridge/src/config.js, email-notifications/src/config.js): the
// *_FILE variant always wins when both are present, so production configs can rely on it
// without accidentally leaving a plaintext fallback active.
export function readSecret(envValue: string | undefined, fileEnvValue: string | undefined): string {
  if (fileEnvValue) {
    try {
      const content = fs.readFileSync(fileEnvValue, 'utf8').trim();
      if (content.length > 0) return content;
    } catch {
      // File not present/readable: fall through to the plain env var (if any).
    }
  }
  return envValue && envValue.trim().length > 0 ? envValue.trim() : '';
}

// Builds an amqp:// connection URL from discrete user/password(+file)/host/port parts when
// RABBITMQ_USER is explicitly set, otherwise falls back to a single RABBITMQ_URL (local dev
// convenience, e.g. docker-compose.mqtt-local.yml which keeps using guest/guest).
export function buildRabbitMqUrl(): string {
  const user = process.env.RABBITMQ_USER;
  const password = readSecret(process.env.RABBITMQ_PASSWORD, process.env.RABBITMQ_PASSWORD_FILE);
  if (user && password) {
    const host = process.env.RABBITMQ_HOST || 'rabbitmq';
    const port = process.env.RABBITMQ_PORT || '5672';
    return `amqp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}`;
  }
  return process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';
}
