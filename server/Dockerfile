FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json build-image.js ./
COPY src ./src
RUN node build-image.js

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# Recovery packages (ADR-0016): the volume mounted here starts owned by the API's user.
RUN mkdir -p /var/lib/opsx/recovery && chown node:node /var/lib/opsx/recovery && chmod 700 /var/lib/opsx/recovery
USER node
EXPOSE 3100
CMD ["node", "dist/main.js"]
