# syntax=docker/dockerfile:1
# One image, three roles: ROLE=api | worker, plus `migrate` for schema changes.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY tsconfig.json build.mjs ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# Production deps only; the Prisma CLI stays for `migrate deploy`.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4000 4001
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:${PORT:-4000}/api/health || wget -qO- http://127.0.0.1:${WORKER_METRICS_PORT:-4001}/health || exit 1
CMD ["node", "--enable-source-maps", "dist/index.js"]
