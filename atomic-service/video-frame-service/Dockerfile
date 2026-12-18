# ---------------------------------------------------------------
# 视频抽帧微服务 (video-frame-service)
#
# 依赖:
#   - ffmpeg / ffprobe（系统级，crv 内部调用）
#   - claude-real-video（crv 提帧 + 拼图）
#   - fastapi / uvicorn（HTTP 服务）
#
# 注: 不使用 "# syntax=docker/dockerfile:1" 语法行 —— 该指令会触发
#     拉取 dockerfile 前端镜像，经 registry-mirror（如 daocloud）时经常
#     超时/EOF；本文件未用任何高级 BuildKit 特性，无需该指令。
# ---------------------------------------------------------------
FROM python:3.11-slim

# 国内镜像源（默认阿里云；可用 --build-arg APT_MIRROR=... / --build-arg PIP_INDEX_URL=... 覆盖）
# 海外/无墙环境可显式传 --build-arg APT_MIRROR="" 走官方源
ARG APT_MIRROR=mirrors.aliyun.com
ARG PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
ENV PIP_DEFAULT_TIMEOUT=120 PIP_RETRIES=5

# 系统依赖（ffmpeg + ffprobe；libgl 与 gcc 供 opencv/torch 等图像依赖使用）
RUN if [ -n "$APT_MIRROR" ]; then \
        sed -i "s|deb.debian.org|$APT_MIRROR|g" /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        ffmpeg \
        libgl1 \
        libglib2.0-0 \
        build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 复制依赖清单并安装 Python 依赖
COPY requirements.txt .
# 这里只运行 crv --no-transcribe；语音识别由独立转录服务负责，无需 PyTorch。
RUN python -m pip install --no-cache-dir -r requirements.txt \
        --index-url "$PIP_INDEX_URL" \
    && python -m pip check

# 复制应用代码
COPY app/ ./app/
COPY processors/ ./processors/
COPY main.py .

# 预留产出/上传/日志卷挂载点
RUN mkdir -p /app/output /app/uploads /app/logs

# 运行入口
CMD ["python", "main.py"]

# 默认端口
EXPOSE 8700
