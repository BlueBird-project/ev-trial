require('dotenv').config();

module.exports = {
  // Por defecto, DRY RUN: nunca se envían correos reales sin configuración explícita.
  dryRun: process.env.EMAIL_DRY_RUN !== 'false',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'bluebird-ev-trial@example.com',
  },
};
