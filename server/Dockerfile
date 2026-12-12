FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node server/package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --chown=node:node server/ ./
USER node
CMD ["node","api.mjs"]
