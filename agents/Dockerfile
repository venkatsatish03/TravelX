# ==========================================
# Production Multi-Stage Dockerfile
# JOURNEY AI ENGINE — Fastify Backend-Only
# ==========================================

# 1. Build Stage
FROM node:22-alpine AS builder

WORKDIR /app

# Install build dependencies
RUN apk add --no-cache python3 make g++

# Copy backend dependencies and shared contracts
COPY backend/package*.json ./backend/
RUN cd backend && npm ci

COPY agents/package*.json ./agents/
RUN cd agents && npm ci

COPY backend/src/shared/contracts/ ./backend/src/shared/contracts/
COPY agents/tsconfig*.json ./agents/
COPY agents/scripts/ ./agents/scripts/
COPY agents/src/ ./agents/src/

RUN cd agents && npm run build

# 2. Production Runtime Stage
FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV APP_PORT=4000
ENV PORT=4000
ENV HOST=0.0.0.0

COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev

COPY agents/package*.json ./agents/
RUN cd agents && npm ci --omit=dev

COPY --from=builder /app/agents/dist ./agents/dist
COPY agents/scripts/ ./agents/scripts/
RUN cd agents && node scripts/link-contract-zod.mjs

WORKDIR /app/agents

# Security: run as non-root node user
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:4000/health || exit 1

CMD ["node", "dist/agents/src/server.js"]
