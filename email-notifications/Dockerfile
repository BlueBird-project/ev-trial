FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

ENV NODE_ENV=production

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=20s \
  CMD node -e "process.exit(require('fs').existsSync(process.env.EMAIL_NOTIFICATIONS_HEALTH_FILE || '/tmp/email-notifications-healthy') ? 0 : 1)"

CMD ["node", "src/index.js"]
