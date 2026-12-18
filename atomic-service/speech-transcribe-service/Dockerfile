# ---------------------------------------------------------------
# 注: 不使用 "# syntax=docker/dockerfile:1" 语法行 —— 该指令会触发
# 拉取 dockerfile 前端镜像，经 registry-mirror（如 daocloud）时经常
# 超时/EOF；本文件未用任何高级 BuildKit 特性，无需该指令。
# ---------------------------------------------------------------
FROM python:3.11-slim

# 国内镜像源（默认阿里云；可用 --build-arg APT_MIRROR=... 覆盖）
# 海外/无墙环境可显式传 --build-arg APT_MIRROR="" 走官方源
ARG APT_MIRROR=mirrors.aliyun.com
ARG PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
ARG TORCH_INDEX_URL=https://mirror.sjtu.edu.cn/pytorch-wheels/cpu
ARG TORCH_VERSION=2.5.1+cpu
# 大体积 CPU wheel 需要较长超时；索引偶发超时不能误判为没有兼容版本。
ENV PIP_DEFAULT_TIMEOUT=120 PIP_RETRIES=5

# 系统依赖（ffmpeg + ffprobe；gcc 用于部分 wheel 编译回退）
RUN if [ -n "$APT_MIRROR" ]; then \
        sed -i "s|deb.debian.org|$APT_MIRROR|g" /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        ffmpeg \
        build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 复制依赖清单并安装 Python 依赖
COPY requirements.txt .
RUN printf 'torch==%s\ntorchaudio==%s\n' "$TORCH_VERSION" "$TORCH_VERSION" > /app/constraints-cpu.txt \
    && python -m pip install --no-cache-dir --only-binary=torch,torchaudio \
        -c /app/constraints-cpu.txt torch torchaudio \
        --index-url "$PIP_INDEX_URL" --extra-index-url "$TORCH_INDEX_URL"
# Transformers 5 要求 torch >= 2.6；本地 FunASR 使用与当前 CPU 栈兼容的 4.x。
RUN printf 'transformers<5\n' >> /app/constraints-cpu.txt \
    && python -m pip install --no-cache-dir -r requirements.txt \
        -c /app/constraints-cpu.txt --index-url "$PIP_INDEX_URL" \
    && python -m pip check \
    && python -c "import torch, torchaudio; assert torch.version.cuda is None; print(torch.__version__, torchaudio.__version__)"

# 复制应用代码（排除本地产出目录，详见 .dockerignore）
COPY app/ ./app/
COPY processors/ ./processors/
COPY main.py .

# 预留产出/上传/日志卷挂载点
RUN mkdir -p /app/output /app/uploads /app/logs

# 本地模型目录挂载点（配合 STS_MODEL_DIR 使用，默认约定 /models）
# 例: docker run -v D:/models:/models -e STS_MODEL_DIR=/models ...
# 故意不用 VOLUME 指令：避免未挂载时产生匿名卷堆积
RUN mkdir -p /models

# 运行入口：启动 HTTP 服务
CMD ["python", "main.py"]

# 默认端口
EXPOSE 8600
