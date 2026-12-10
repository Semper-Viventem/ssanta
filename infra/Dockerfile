# syntax=docker/dockerfile:1

# Multi-stage production container for @ssanta/backend.
# Portable across Google Cloud Run and a personal VPS (behind Caddy/Nginx).

FROM node:22-alpine AS builder
WORKDIR /app

# Copy root manifests and all workspace package.json files so npm ci resolves
# the full npm v10 workspace graph deterministically.
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json ./shared/package.json
COPY backend/package.json ./backend/package.json
COPY web/package.json ./web/package.json
COPY firebase/package.json ./firebase/package.json

RUN npm ci --workspace=@ssanta/shared --workspace=@ssanta/backend --include-workspace-root

COPY shared/tsconfig.json ./shared/tsconfig.json
COPY shared/src ./shared/src
COPY backend/tsconfig.json ./backend/tsconfig.json
COPY backend/src ./backend/src

RUN npm run build --workspace=@ssanta/shared \
  && npm run build --workspace=@ssanta/backend

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/package.json
COPY backend/package.json ./backend/package.json
COPY web/package.json ./web/package.json
COPY firebase/package.json ./firebase/package.json

RUN npm ci --omit=dev --workspace=@ssanta/shared --workspace=@ssanta/backend \
  && npm cache clean --force

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/backend/dist ./backend/dist

USER node
EXPOSE 8080

CMD ["node", "backend/dist/index.js"]
