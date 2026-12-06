FROM node:22.23.5-bookworm-slim AS build
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

# Install from the workspace root so workspace:* links resolve consistently.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/website/package.json apps/website/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile

COPY apps/website apps/website
COPY packages/ui packages/ui
RUN mkdir -p apps/website/public

ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SITE_INDEXABLE=false \
    NEXT_PUBLIC_SITE_URL=
RUN pnpm build

FROM node:22.23.5-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app

RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --home-dir /home/nextjs nextjs \
 && mkdir -p /home/nextjs \
 && chown nextjs:nodejs /home/nextjs

COPY --from=build --chown=nextjs:nodejs /app/apps/website/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/apps/website/.next/static ./apps/website/.next/static
COPY --from=build --chown=nextjs:nodejs /app/apps/website/public ./apps/website/public

USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/robots.txt').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "apps/website/server.js"]
