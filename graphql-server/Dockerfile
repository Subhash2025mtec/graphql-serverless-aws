# Official Node.js image; CI can switch to an equivalent mirror if a registry throttles it.
ARG NODE_IMAGE=public.ecr.aws/docker/library/node:22-alpine

# ---------- build stage ----------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---------- runtime stage ----------
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=4000 \
    NODE_EXTRA_CA_CERTS=/app/rds-ca.pem
WORKDIR /app

# Amazon RDS CA bundle so TLS connections to RDS are fully verified.
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/rds-ca.pem
RUN chmod 0444 /app/rds-ca.pem

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

# Run as the unprivileged 'node' user (ECS also sets a read-only root filesystem).
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/healthz || exit 1
CMD ["node", "dist/index.js"]
