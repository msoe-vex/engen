FROM node:22-alpine AS deps
WORKDIR /app
COPY packages/shared ./packages/shared
COPY website/package.json website/package-lock.json* ./website/
WORKDIR /app/packages/shared
RUN npm ci && npm run build
WORKDIR /app/website
RUN npm ci \
  && mkdir -p node_modules/@engineering-notebook \
  && rm -rf node_modules/@engineering-notebook/shared \
  && cp -R /app/packages/shared node_modules/@engineering-notebook/shared

FROM node:22-alpine AS builder
WORKDIR /app/website
COPY --from=deps /app/website/node_modules ./node_modules
# Repo-root .dockerignore must exclude website/node_modules: host file: installs
# are symlinks and would replace the directory package from deps (Docker error
# "cannot replace to directory .../shared with file").
COPY website/ ./
COPY --from=deps /app/packages/shared /app/packages/shared
RUN mkdir -p node_modules/@engineering-notebook \
  && rm -rf node_modules/@engineering-notebook/shared \
  && cp -R /app/packages/shared node_modules/@engineering-notebook/shared
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/website/package*.json ./
COPY --from=builder /app/website/node_modules ./node_modules
COPY --from=builder /app/website/.next ./.next
COPY --from=builder /app/website/public ./public
COPY --from=builder /app/website/next.config.ts ./next.config.ts
EXPOSE 3000
CMD ["npm", "run", "start", "--", "-p", "3000"]
