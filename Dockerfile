FROM node:26-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && node scripts/package.mjs

FROM node:26-bookworm AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=8080 HOSTNAME=0.0.0.0 PROOF_DATA_DIR=/data PROOF_AGENT=openai PROOF_BACKEND=sprites PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=build /app/.next/standalone ./
# The standalone package has no node_modules/.bin, so call the CLI by path.
RUN node node_modules/playwright/cli.js install --with-deps chromium && mkdir -p /data && chown -R node:node /data /app /ms-playwright
USER node
EXPOSE 8080
CMD ["node","server.js"]
