# syntax=docker/dockerfile:1
# Build context: thư mục gốc của repo.  docker build -f apps/web/Dockerfile .
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @snapshot/web...
COPY packages/shared packages/shared
COPY apps/web apps/web
# NEXT_PUBLIC_* được nhúng vào bundle lúc build: đây là địa chỉ API mà TRÌNH DUYỆT gọi tới.
ARG NEXT_PUBLIC_API_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @snapshot/shared build \
 && pnpm --filter @snapshot/web snaps:gen \
 && pnpm --filter @snapshot/web build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# output: 'standalone' + outputFileTracingRoot = root repo nên server.js nằm ở apps/web/
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# public/snaps/ (sinh bởi snaps:gen) chứa template HTML/CSS/ảnh/font mà iframe tải qua /snaps/<id>/...
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
