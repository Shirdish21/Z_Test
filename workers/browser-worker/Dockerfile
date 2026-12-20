# Z-Test Playwright Browser Worker
# Separately deployable container with Chromium pre-installed.
FROM mcr.microsoft.com/playwright:v1.50.0-noble

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npx playwright install chromium

COPY tsconfig.json ./
COPY src ./src

ENV NODE_ENV=production
ENV PORT=4001
ENV MAX_CONCURRENCY=2
ENV ALLOW_LOCALHOST_TARGETS=false

# Run as non-root Playwright user provided by base image
USER pwuser

EXPOSE 4001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npx", "tsx", "src/server.ts"]
