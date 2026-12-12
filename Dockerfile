# syntax=docker/dockerfile:1.7
#
# One small multi-arch image (linux/amd64, linux/arm64). The web app and the
# server bundle are built once on the runner's own platform ($BUILDPLATFORM);
# only the tiny runtime stage is per-architecture, so arm64 builds stay fast.
# The server is bundled into one file and uses Node's built-in SQLite, so the
# runtime image has no node_modules and no native modules.

# ---- 1. Build ---------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY shared/ shared/
COPY server/ server/
COPY web/ web/
ARG HOMEJOT_VERSION=dev
ENV HOMEJOT_VERSION=$HOMEJOT_VERSION
RUN npm run build -w web && npm run build -w server

# ---- 2. Runtime -------------------------------------------------------------
FROM node:26-alpine
LABEL org.opencontainers.image.title="HomeJot" \
      org.opencontainers.image.description="Self-hosted notes with reliable sync" \
      org.opencontainers.image.source="https://github.com/adam-FI01/homejot" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app
COPY --from=build /src/server/dist/ ./
COPY --from=build /src/web/dist/web/browser/ ./web/
RUN mkdir -p /data && chown node:node /data

# A small heap keeps HomeJot comfortable on a 4 GB Raspberry Pi next to other apps.
ENV NODE_ENV=production \
    NODE_OPTIONS="--max-old-space-size=128 --enable-source-maps" \
    HOMEJOT_DATA_DIR=/data \
    HOMEJOT_WEB_DIR=/app/web \
    HOMEJOT_PORT=8080

USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["node", "main.js"]
