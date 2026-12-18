# 智能体执行 worker 生产镜像
# 构建（在仓库根，同 docker-compose-prod.yml 的 build 段）：
#   docker build -f pi-runtime/Dockerfile -t ai-sec/pi-runtime:latest .
# 依赖锁定用 pnpm-lock.yaml（项目实际包管理器为 pnpm；仓库内 package-lock.json 已陈旧停用）
# 源可覆盖（默认国内镜像，服务器外网受限环境直接可用）：
#   --build-arg ALPINE_MIRROR=https://mirrors.aliyun.com \
#   --build-arg NPM_REGISTRY=https://registry.npmmirror.com
ARG ALPINE_MIRROR=https://mirrors.aliyun.com
ARG NPM_REGISTRY=https://registry.npmmirror.com

FROM node:22-alpine

# ARG 在 FROM 前声明仅供 FROM 行使用，阶段内需重新声明才能带入默认值
ARG ALPINE_MIRROR
ARG NPM_REGISTRY

# apk 换镜像源（dl-cdn 在部分内网不可达）后装 docker CLI：
# worker 用它连 dind(TLS 2376) 创建/销毁沙箱容器，镜像内必须自带
RUN sed -i "s#https://dl-cdn.alpinelinux.org#${ALPINE_MIRROR}#g" /etc/apk/repositories \
  && apk add --no-cache docker-cli

WORKDIR /app

RUN npm config set registry ${NPM_REGISTRY} && npm install -g pnpm@10
COPY pi-runtime/package.json pi-runtime/pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile

COPY pi-runtime/src ./src
COPY pi-runtime/runtime-models.json ./models.json

ENV NODE_ENV=production
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD node -e "fetch('http://127.0.0.1:8788/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/worker.ts"]
