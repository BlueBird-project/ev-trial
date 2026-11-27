require('dotenv').config();

module.exports = {
  // DRY RUN by default: real emails are never sent without explicit configuration.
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
