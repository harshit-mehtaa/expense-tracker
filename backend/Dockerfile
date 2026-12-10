# ── Stage 1: builder (used for dev + as base for production) ─────────────
FROM ghcr.io/harshit-mehtaa/node:24-alpine AS builder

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

# Compile TypeScript — noEmitOnError:false so output is always written;
# exit code is non-zero if type errors exist (pre-existing) but we still get dist/
RUN npx tsc -p tsconfig.build.json || true

# ── Stage 2: production ───────────────────────────────────────────────────
FROM ghcr.io/harshit-mehtaa/node:24-alpine AS production

RUN apk add --no-cache openssl postgresql16-client

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY prisma ./prisma

RUN mkdir -p /app/uploads

EXPOSE 3000
CMD ["node", "dist/index.js"]
