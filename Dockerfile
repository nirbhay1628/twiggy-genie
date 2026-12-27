FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY services ./services
COPY packages ./packages
COPY apps ./apps
COPY data ./data
RUN mkdir -p /var/lib/twiggy && chown node:node /var/lib/twiggy
USER node
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/var/lib/twiggy/commerce.db MCP_INTERNAL_URL=http://127.0.0.1:3000/mcp
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","--experimental-strip-types","services/server.ts"]
