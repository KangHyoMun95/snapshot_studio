# syntax=docker/dockerfile:1
# Build context: thư mục gốc của repo.  docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Chỉ copy manifest trước để tận dụng cache của lớp cài dependency
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @snapshot/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @snapshot/shared build && pnpm --filter @snapshot/api build
# Gói riêng api + dependency production (kèm @snapshot/shared đã build) vào /out
RUN pnpm --filter @snapshot/api --prod deploy --legacy /out

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
