FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY convex ./convex
COPY docker/convex-init.sh ./docker/convex-init.sh
CMD ["sh", "docker/convex-init.sh"]
