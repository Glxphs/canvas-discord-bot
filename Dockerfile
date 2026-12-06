# ============================================================================
# Stage 1: Build TypeScript & Native SQLite Bindings
# ============================================================================
FROM node:20-bookworm-slim AS builder

WORKDIR /app

# Install build tools for better-sqlite3 native compilation (supports x86_64 & ARM64 Oracle Ampere)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ============================================================================
# Stage 2: Minimal Production Runtime
# ============================================================================
FROM node:20-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

# Ensure SQLite data directory exists
RUN mkdir -p /app/data

CMD ["node", "dist/index.js"]
