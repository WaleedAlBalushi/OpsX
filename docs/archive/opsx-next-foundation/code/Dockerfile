# One image for api, worker and migrate (different commands). Debian, not Alpine: the Temporal worker's native
# core and the SWC workflow bundler need glibc.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/crypto/package.json packages/crypto/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/aws/package.json packages/aws/
COPY packages/operations/package.json packages/operations/
COPY packages/backup/package.json packages/backup/
COPY packages/splunk/package.json packages/splunk/
COPY packages/assurance/package.json packages/assurance/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN npx -y npm@10.9.2 ci --no-fund --no-audit
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build && npx -y npm@10.9.2 prune --omit=dev --no-fund --no-audit

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/crypto/package.json packages/crypto/
COPY --from=build /app/packages/crypto/dist packages/crypto/dist
COPY --from=build /app/packages/contracts/package.json packages/contracts/
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/packages/db/package.json packages/db/
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/db/migrations packages/db/migrations
COPY --from=build /app/packages/aws/package.json packages/aws/
COPY --from=build /app/packages/aws/dist packages/aws/dist
COPY --from=build /app/packages/operations/package.json packages/operations/
COPY --from=build /app/packages/operations/dist packages/operations/dist
COPY --from=build /app/packages/backup/package.json packages/backup/
COPY --from=build /app/packages/backup/dist packages/backup/dist
COPY --from=build /app/packages/splunk/package.json packages/splunk/
COPY --from=build /app/packages/splunk/dist packages/splunk/dist
COPY --from=build /app/packages/assurance/package.json packages/assurance/
COPY --from=build /app/packages/assurance/dist packages/assurance/dist
COPY --from=build /app/apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/worker/package.json apps/worker/
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY --from=build /app/apps/web/dist apps/web/dist
# Backup store and exports: owned by the app user, so new named volumes start writable for it.
RUN mkdir -p /var/lib/opsx/artifacts /var/lib/opsx/exports && chown -R node:node /var/lib/opsx
USER node
CMD ["node", "apps/api/dist/main.js"]
