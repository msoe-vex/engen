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

WORKDIR /app

COPY services/compile/package*.json ./
RUN npm ci --omit=dev

# Build and install @engineering-notebook/shared
COPY packages/shared/package.json ./shared-pkg/
COPY packages/shared/tsconfig.json ./shared-pkg/
COPY packages/shared/src ./shared-pkg/src
RUN npm --prefix shared-pkg install --ignore-scripts \
  && npm --prefix shared-pkg run build \
  && mkdir -p /app/node_modules/@engineering-notebook/shared \
  && cp -r shared-pkg/package.json shared-pkg/dist /app/node_modules/@engineering-notebook/shared/ \
  && rm -rf shared-pkg

COPY services/compile/tsconfig.json ./
COPY services/compile/src ./src

# The compile service owns the PDF template and fonts.
COPY services/compile/template /app/template

ENV TEMPLATE_DIR=/app/template
ENV CORE_API_URL=http://core:8080
ENV COMPILE_MODE=server
ENV PORT=8090
EXPOSE 8090

ENTRYPOINT ["npx", "tsx", "src/index.ts"]
