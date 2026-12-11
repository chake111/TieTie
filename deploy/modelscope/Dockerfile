FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN corepack enable && pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
RUN pnpm build && pnpm --offline --filter @tietie/server deploy --prod /out/server

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=7860 DATA_DIR=/tmp/tietie-data EPHEMERAL_STORAGE=1 TRUSTED_PROXY_CIDRS=none
WORKDIR /app
COPY --from=build /out/server apps/server
COPY --from=build /src/apps/web/dist apps/web/dist
COPY LICENSE SOURCE_SHA ./
USER node
EXPOSE 7860
CMD ["node", "apps/server/dist/index.js"]
