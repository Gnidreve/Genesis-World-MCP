FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:26-alpine
WORKDIR /app
# Links the GHCR package to this repository.
LABEL org.opencontainers.image.source=https://github.com/Gnidreve/Genesis-World-MCP
ENV NODE_ENV=production
ENV MCP_TRANSPORT=http
ENV MCP_HOST=0.0.0.0
ENV MCP_PORT=3000
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
RUN addgroup -S mcp && adduser -S -G mcp mcp \
  && chown -R mcp:mcp /app
USER mcp
EXPOSE 3000
ENTRYPOINT ["node", "dist/index.js"]
