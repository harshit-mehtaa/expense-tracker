# ── Stage 1: builder (used for dev) ──────────────────────────────────────
# Same pinned base as the backend, so both build on one Alpine release.
FROM ghcr.io/harshit-mehtaa/node:24-alpine3.23 AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# The commit shown in the sidebar footer: .git is not in the build context, so CI and
# the Makefile pass it in. Empty means the footer says "development".
ARG APP_COMMIT=""
ENV APP_COMMIT=$APP_COMMIT

EXPOSE 5173

# ── Stage 2: production (static build served by nginx) ───────────────────
FROM builder AS production

# `npm run build` is `tsc && vite build`: vite alone strips types without checking them,
# so a type error would otherwise ship.
RUN npm run build

FROM ghcr.io/harshit-mehtaa/nginx:alpine AS production-server
COPY --from=production /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
