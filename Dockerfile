# Production images for OrByte. Build one target at a time:
#   docker build --target api -t orbyte-api .
#   docker build --target web --build-arg API_ORIGIN=http://api:3000 -t orbyte-web .
#   docker build --target migrate -t orbyte-migrate .
# shortcut: images keep the full workspace node_modules (dev tools included, ~1 GB); switch to `pnpm deploy --prod`
# and Next.js standalone output when image size or attack surface starts to matter.
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/api/prisma apps/api/prisma
COPY apps/api/prisma.config.ts apps/api/prisma.config.ts
# prisma generate (postinstall) needs a URL shape only; nothing connects at build time.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm install --frozen-lockfile
COPY . .
# Next.js bakes rewrites in at build time, so the API address the web server proxies to is a build argument.
ARG API_ORIGIN=http://api:3000
ENV API_ORIGIN=$API_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @orbyte/api build && pnpm --filter @orbyte/web build

# Applies pending migrations, then exits. Run it before starting a new api version.
FROM build AS migrate
WORKDIR /app/apps/api
USER node
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM build AS api
WORKDIR /app/apps/api
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/v1/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

FROM build AS web
WORKDIR /app/apps/web
ENV NODE_ENV=production
# next start writes its image/fetch cache here.
RUN chown -R node:node .next
USER node
EXPOSE 3001
CMD ["pnpm", "start"]
