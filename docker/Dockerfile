# syntax=docker/dockerfile:1
# Build context: repository root.  docker build -f docker/Dockerfile .

# --- frontend bundle (architecture independent) ------------------------------
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY shared /build/shared
COPY frontend/ ./
RUN npm run build
# gzip + brotli copies of the text files, served as-is by the backend (media is never touched)
COPY docker/precompress.mjs /build/precompress.mjs
RUN node /build/precompress.mjs dist

# --- backend compile (architecture independent output) -----------------------
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim AS backend
WORKDIR /build/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --ignore-scripts
COPY shared /build/shared
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

# --- mock Immich, only for compose.dev.yaml ----------------------------------
FROM backend AS mock
COPY backend/test ./test
USER node
ENV MOCK_HOST=0.0.0.0 MOCK_PORT=2283
EXPOSE 2283
CMD ["npm", "run", "mock"]

# --- runtime dependencies, installed for the target architecture -------------
# better-sqlite3 ships prebuilt binaries (linux x64/arm64) in the package, no compiler
# needed. --ignore-scripts stops npm 10 from recompiling it because of binding.gyp.
FROM node:26-bookworm-slim AS deps
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
# fail the build, not the first start, if the native module cannot load
RUN node -e "const D=require('better-sqlite3'); new D(':memory:').close()"

# --- final image -------------------------------------------------------------
FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=8443 \
    STATIC_DIR=/app/public
COPY --from=deps /app/node_modules ./node_modules
COPY backend/package.json ./
COPY --from=backend /build/backend/dist ./dist
COPY --from=frontend /build/frontend/dist ./public
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/healthcheck.mjs ./healthcheck.mjs
RUN mkdir -p /data && chown node:node /data && chmod 0700 /data
USER 1000:1000
VOLUME ["/data"]
EXPOSE 8443
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "/app/healthcheck.mjs"]
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "/app/dist/server.js"]
