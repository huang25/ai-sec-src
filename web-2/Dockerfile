# =============================================================================
# web 生产镜像（ai-sec 平台前端，Vue3 + AntdV，pnpm workspace）
# 构建：docker build -t aisec-web:latest .
# 产物：vite build 的 dist 由容器内 nginx 托管（nginx-docker.conf），
#       对外经统一入口 nginx 的 / 路由访问
# 注意：生产构建读取 .env.production（VITE_BASE_API_URL='' 同源相对路径，
#       由统一入口 nginx 的 /api/ 直通转发到 nest-admin）
# =============================================================================
ARG NPM_REGISTRY=https://registry.npmmirror.com

# ---------------- 构建阶段 ----------------
FROM node:22-alpine AS builder
ARG NPM_REGISTRY
WORKDIR /app
ENV HUSKY=0
RUN npm config set registry ${NPM_REGISTRY} && npm install -g pnpm@10

# 先拷 manifests + packages（install 的 postinstall 会 nx:build 编译 workspace 子包，
# 必须有源码），命中依赖层缓存
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages ./packages
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ---------------- 运行阶段：nginx 托管静态产物 ----------------
FROM nginx:1.27-alpine
ENV TZ=Asia/Shanghai
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx-docker.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
