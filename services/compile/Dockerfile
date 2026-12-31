# One-shot PDF compile job (scale-to-zero / `docker compose run --rm`).
FROM node:22-bookworm

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    texlive-luatex \
    texlive-fonts-recommended \
    texlive-fonts-extra \
    texlive-latex-recommended \
    texlive-latex-extra \
    texlive-plain-generic \
    texlive-science \
    lmodern \
    fonts-liberation \
    fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

# npm ci needs the lockfile's file:../../packages/shared path to exist.
WORKDIR /build
COPY packages/shared ./packages/shared
COPY services/compile/package.json services/compile/package-lock.json ./services/compile/
WORKDIR /build/packages/shared
RUN npm ci && npm run build
WORKDIR /build/services/compile
RUN npm ci --omit=dev --install-links=false \
  && mkdir -p node_modules/@engineering-notebook \
  && rm -rf node_modules/@engineering-notebook/shared \
  && cp -R /build/packages/shared node_modules/@engineering-notebook/shared

COPY services/compile/tsconfig.json ./
COPY services/compile/src ./src
COPY services/compile/template ./template

# Keep the runtime layout used by Compose and the PDF smoke mount.
WORKDIR /app
RUN cp -a /build/services/compile/. /app/ \
  && rm -rf /build

ENV TEMPLATE_DIR=/app/template
ENV CORE_API_URL=http://core:8080
ENV COMPILE_MODE=server
ENV PORT=8090
EXPOSE 8090

ENTRYPOINT ["npx", "tsx", "src/index.ts"]
