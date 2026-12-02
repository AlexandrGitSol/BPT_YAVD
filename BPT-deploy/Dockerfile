FROM node:22-bookworm-slim AS base
WORKDIR /app

FROM base AS dependencies
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund

FROM dependencies AS build
COPY apps/ apps/
COPY packages/ packages/
COPY prisma/ prisma/
COPY tsconfig.base.json ./
ARG NEXT_PUBLIC_SAME_ORIGIN=1
ENV NEXT_PUBLIC_SAME_ORIGIN=$NEXT_PUBLIC_SAME_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN npm run prisma:generate && npm run build

FROM base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

FROM build AS api-dependencies
RUN npm ci --omit=dev --workspace apps/api --include-workspace-root --no-audit --no-fund \
    && npm run prisma:generate

FROM base AS api
RUN apt-get update && apt-get install -y --no-install-recommends openssl postgresql-client-15 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /app/artifacts/backups
ENV NODE_ENV=production API_HOST=0.0.0.0 PORT=3001 PG_BIN=/usr/bin \
    BPT_BACKUP_DIR=/app/artifacts/backups BPT_PUBLIC_HOST=1
COPY --from=api-dependencies /app/node_modules ./node_modules
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/prisma ./prisma
COPY scripts/data/ ./scripts/data/
COPY scripts/database-archive.mjs scripts/seed-sheets.mjs scripts/import-accounts.mjs scripts/show-codes.mjs ./scripts/
USER node
EXPOSE 3001
CMD ["sh", "-ec", "./node_modules/.bin/prisma migrate deploy && exec node apps/api/dist/main.js"]
