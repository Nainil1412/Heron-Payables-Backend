FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM build AS test
USER node
CMD ["npm","test"]

FROM node:24-bookworm-slim AS production-deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS api
WORKDIR /app
COPY --from=production-deps --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/dist dist
COPY --from=build --chown=node:node /app/migrations migrations
COPY --from=build --chown=node:node /app/docs docs
COPY --from=build --chown=node:node /app/samples samples
COPY --from=build --chown=node:node /app/package.json package.json
USER node
EXPOSE 3000
CMD ["node","dist/server.js"]

FROM mcr.microsoft.com/playwright:v1.66.0-noble AS e2e
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tests tests
COPY playwright.config.ts playwright.config.ts
COPY samples samples
CMD ["sh","-c","node tests/proxy.cjs & npx playwright test"]
