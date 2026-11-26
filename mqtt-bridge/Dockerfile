FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

ENV NODE_ENV=production

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=20s \
  CMD node -e "process.exit(require('fs').existsSync(process.env.MQTT_HEALTH_FILE || '/tmp/mqtt-bridge-healthy') ? 0 : 1)"

CMD ["node", "src/index.js"]
