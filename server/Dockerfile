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
# Restic for backup storage upkeep (ADR-0016 amendment 4): pinned release, checked against its published SHA-256.
ARG TARGETARCH=amd64
RUN set -e; v=0.19.1; \
    case "$TARGETARCH" in \
      amd64) h=f415415624dcc452f2a02b8c33641791a8c6d6d3b65bbb3543fcf9a25151585c ;; \
      arm64) h=a5f64aaab53d51e311fa3829124c5b703f2d14cf187d8640b6be3b2b49376465 ;; \
      *) echo "no restic for $TARGETARCH"; exit 1 ;; \
    esac; \
    wget -qO /tmp/restic.bz2 "https://github.com/restic/restic/releases/download/v$v/restic_${v}_linux_$TARGETARCH.bz2"; \
    echo "$h  /tmp/restic.bz2" | sha256sum -c -; \
    bunzip2 -c /tmp/restic.bz2 > /usr/local/bin/restic; rm /tmp/restic.bz2; chmod 755 /usr/local/bin/restic; \
    /usr/local/bin/restic version
# age: each S3 repository's password is escrowed in the bucket, encrypted to the owner's recovery keys (public keys only).
RUN apk add --no-cache age && age --version
# pg_dump/pg_restore for OpsX's own backup (ADR-0026 §8), the same major version as the db service (postgres:17).
RUN apk add --no-cache postgresql17-client && pg_dump --version
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# Recovery packages (ADR-0016): the volume mounted here starts owned by the API's user.
RUN mkdir -p /var/lib/opsx/recovery && chown node:node /var/lib/opsx/recovery && chmod 700 /var/lib/opsx/recovery
USER node
EXPOSE 3100
CMD ["node", "dist/main.js"]
