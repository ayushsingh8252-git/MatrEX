# MATRIX cloud browser worker. Build from the repository root:
#   docker compose --profile worker up --build -d
FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /app
COPY worker/package.json worker/package-lock.json ./
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm ci --omit=dev
COPY worker/main.mjs worker/guard.mjs worker/egress.mjs worker/adapters.mjs worker/forms.mjs worker/readiness.mjs worker/probe.mjs ./
# the same form filler as the browser extension
COPY extension/fill.js ./fill.js
USER pwuser
CMD ["node", "main.mjs"]
