# =============================================================================
# nest-admin 生产镜像（ai-sec 平台后端，NestJS 11 + Fastify + TypeORM/PostgreSQL）
# 构建：docker build -t aisec-nest-admin:latest .
# 运行：NODE_ENV=production 由 compose 注入；敏感配置（DB/Redis/JWT/网关账密）
#       全部经 compose environment 覆盖注入
# =============================================================================
ARG NPM_REGISTRY=https://registry.npmmirror.com

# ---------------- 构建阶段：安装全量依赖并编译 ----------------
# 基础镜像优先使用服务器已有镜像（构建时 BUILDX_BUILDER=default，docker 驱动直接用本地 image store）
FROM node:22-alpine AS builder
ARG NPM_REGISTRY
WORKDIR /app
RUN npm config set registry ${NPM_REGISTRY} && npm install -g pnpm@9

# 先拷 manifests，命中依赖层缓存
COPY package.json pnpm-lock.yaml .npmrc ./
# postinstall(gen-env-types) 自带 || true 容错，依赖全量装好后 tsx 可用
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ---------------- 生产依赖阶段：仅生产 node_modules ----------------
FROM node:22-alpine AS prod-deps
ARG NPM_REGISTRY
WORKDIR /app
RUN npm config set registry ${NPM_REGISTRY} && npm install -g pnpm@9
COPY package.json pnpm-lock.yaml .npmrc ./
# --ignore-scripts：跳过 postinstall(gen-env-types，依赖 devDeps 的 tsx)
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

# ---------------- 运行阶段 ----------------
FROM node:22-alpine
WORKDIR /app
ENV TZ=Asia/Shanghai \
    NODE_ENV=production \
    NODE_OPTIONS=--openssl-legacy-provider
RUN ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo 'Asia/Shanghai' > /etc/timezone

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./
# 基础配置（APP_PORT/APP_NAME/MINIO_* 等，不含数据库与口令）

EXPOSE 7001
CMD ["node", "dist/main"]
