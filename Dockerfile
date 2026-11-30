FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=10000 \
    DB_PATH=/var/data/yyc.db \
    TRUST_PROXY=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN mkdir -p /var/data
EXPOSE 10000
CMD ["node", "scripts/start-all.js"]
