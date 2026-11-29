# syntax=docker/dockerfile:1
# Smash It Up CourtOS — web (customer app + reception dashboard).
# Stage 1 builds the static bundle; stage 2 serves it with nginx and proxies /api/ to the `api` service.

FROM node:22-alpine AS build
WORKDIR /app
ENV CI=true \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    npm_config_fund=false \
    npm_config_audit=false
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Absolute origin for link-preview tags (og:image), e.g. https://book.smashitup.in. Optional.
ARG VITE_PUBLIC_ORIGIN=""
ENV VITE_PUBLIC_ORIGIN=${VITE_PUBLIC_ORIGIN}
RUN npm run build

FROM nginx:1.27-alpine AS web
LABEL org.opencontainers.image.title="courtos-web" \
      org.opencontainers.image.description="Smash It Up CourtOS web app (KVS Ventures)" \
      org.opencontainers.image.vendor="Mashnu AI"
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
