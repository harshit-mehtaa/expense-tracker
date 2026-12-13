# ── Stage 1: builder (used for dev + as base for production) ─────────────
# Alpine pinned to 3.23, not the floating 24-alpine: postgresql16-client (below) must
# match the postgres:16 db image, and Alpine 3.25 no longer ships it.
FROM ghcr.io/harshit-mehtaa/node:24-alpine3.23 AS builder

# Prisma requires OpenSSL on Alpine. postgresql16-client provides pg_dump for the
# in-app backup (GET /api/admin/backup); its major version must match the db image.
RUN apk add --no-cache openssl postgresql16-client

WORKDIR /app

# Install dependencies first (layer caching)
COPY package*.json ./
RUN npm ci

# Copy source
COPY . .

# Generate Prisma client
RUN npx prisma generate

# Compile TypeScript. A type error fails the build: `|| true` here used to ship
# whatever tsc emitted even when it reported errors.
RUN npx tsc -p tsconfig.build.json

# The seed as plain JS: the production stage has no tsx, and migrate runs the seed there.
RUN npx tsc -p tsconfig.seed.json

# ── Stage 2: production ───────────────────────────────────────────────────
FROM ghcr.io/harshit-mehtaa/node:24-alpine3.23 AS production

RUN apk add --no-cache openssl postgresql16-client

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-seed ./dist-seed
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY prisma ./prisma

RUN mkdir -p /app/uploads

EXPOSE 3000
CMD ["node", "dist/index.js"]
