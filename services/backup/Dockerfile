FROM node:22-bookworm

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

# npm ci needs the lockfile's file:../../packages/shared path to exist.
WORKDIR /build
COPY packages/shared ./packages/shared
COPY services/backup/package.json services/backup/package-lock.json ./services/backup/
WORKDIR /build/packages/shared
RUN npm ci && npm run build
WORKDIR /build/services/backup
RUN npm ci --omit=dev --install-links=false \
  && mkdir -p node_modules/@engineering-notebook \
  && rm -rf node_modules/@engineering-notebook/shared \
  && cp -R /build/packages/shared node_modules/@engineering-notebook/shared

COPY services/backup/tsconfig.json ./
COPY services/backup/src ./src
COPY services/compile/src /compile/src
COPY services/compile/template /app/template

WORKDIR /app
RUN cp -a /build/services/backup/. /app/ \
  && mkdir -p /compile/node_modules/@engineering-notebook \
  && cp -R /app/node_modules/@engineering-notebook/shared /compile/node_modules/@engineering-notebook/shared \
  && rm -rf /build

ENV TEMPLATE_DIR=/app/template
ENV CORE_API_URL=http://core:8080
ENV NODE_PATH=/app/node_modules
ENV PORT=8092
EXPOSE 8092

ENTRYPOINT ["npx", "tsx", "src/server.ts"]
