# One image: the API, the retention sweep and the built console.
# Runs TypeScript through tsx rather than emitting, same as the parent platform.
# A frozen install compares the lockfile against every workspace member, so every manifest goes in
# before the filter decides what is downloaded.
FROM scratch AS manifests
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/contract/package.json packages/contract/
COPY packages/sdk/package.json packages/sdk/

FROM node:26-slim AS base
WORKDIR /app
COPY --from=manifests / ./
# Node 25 stopped shipping corepack, so pnpm is installed at the version packageManager names.
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"

FROM base AS deps
# The trailing dots take the workspace packages the app imports, with their own dependencies.
RUN pnpm install --filter @routly/server... --frozen-lockfile

# The console is static files, the same on every platform, so it builds on the runner's own:
# under QEMU the arm64 vite build dies with an illegal instruction.
FROM --platform=$BUILDPLATFORM node:26-slim AS console
WORKDIR /app
COPY --from=manifests / ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"
RUN pnpm install --filter @routly/web... --frozen-lockfile
COPY packages/contract packages/contract
COPY apps/web apps/web
RUN pnpm --filter @routly/web build

# DB-IP Lite Country (CC BY 4.0), so an install names countries without asking anyone. DB-IP publishes
# a file a month: a newer one is both arguments moved together.
FROM --platform=$BUILDPLATFORM node:26-slim AS countries
ARG DBIP_MONTH=2026-12
ARG DBIP_SHA256=377db6bea7629904eace4bfc84291d1bf9008bc05c71a1b24af2ffa37b10c521
ADD --checksum=sha256:${DBIP_SHA256} https://download.db-ip.com/free/dbip-country-lite-${DBIP_MONTH}.mmdb.gz /country.mmdb.gz
RUN gunzip /country.mmdb.gz

FROM base
# tsx runs the sources, so what the build stage installed is the runtime: there is nothing to emit.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=deps /app/packages/contract/node_modules ./packages/contract/node_modules
COPY packages/contract packages/contract
COPY apps/server apps/server
COPY --from=console /app/apps/web/dist ./apps/server/console
COPY --from=countries --chmod=644 /country.mmdb /app/geoip/country.mmdb
# The gateway writes the shared media volume as UID 10001 (gateway/Dockerfile), so the server
# runs as the same id: an existing volume stays writable by both without a host-side chown.
RUN groupadd --gid 10001 routly \
 && useradd --uid 10001 --gid routly --create-home --shell /usr/sbin/nologin routly \
 && mkdir -p /media/live /app/apps/server/var \
 && chown -R routly:routly /media /app/apps/server/var \
 && chmod 0755 /app/geoip && chmod 0644 /app/geoip/country.mmdb
WORKDIR /app/apps/server
ENV HOME=/home/routly \
    FS_CONSOLE_DIR=/app/apps/server/console FS_MEDIA_DIR=/media FS_LIVE_DIR=/media/live \
    FS_GEOIP_DB=/app/geoip/country.mmdb
USER routly
EXPOSE 5181
# node directly, not through pnpm, which does not pass SIGTERM on: the server has to hear it to
# close the database before Docker kills the container.
CMD ["node", "--import", "tsx", "src/index.ts"]
