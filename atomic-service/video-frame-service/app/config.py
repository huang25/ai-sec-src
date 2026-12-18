# -*- coding: utf-8 -*-
"""视频抽帧微服务 —— 集中配置。

环境变量（前缀 VFS_）：
  VFS_HOST / VFS_PORT          HTTP 监听（默认 0.0.0.0 / 8700）
  VFS_OUTPUT_ROOT              产出物根目录（默认 ./output）
  VFS_UPLOAD_TEMP              上传临时目录（默认 ./uploads）
  VFS_LOG_DIR                  日志目录（默认 ./logs）
  VFS_LOG_LEVEL                日志级别（默认 INFO）
  VFS_WORKERS                  并发线程数（默认 2）
  VFS_TIMEOUT_FRAME            提帧超时秒数（默认 600）
  VFS_GRID                     是否生成 3×3 拼图（1/0，默认 1）
"""
from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

PROCESSORS_DIR = PROJECT_ROOT / "processors"
CRV_RUN = PROCESSORS_DIR / "crv_run.py"

ALLOWED_EXTS = {".mp4", ".avi", ".mov", ".mkv", ".flv", ".wmv", ".webm", ".m4v"}

OUTPUT_ROOT = Path(os.environ.get("VFS_OUTPUT_ROOT", PROJECT_ROOT / "output"))
UPLOAD_TEMP = Path(os.environ.get("VFS_UPLOAD_TEMP", PROJECT_ROOT / "uploads"))
LOG_DIR = Path(os.environ.get("VFS_LOG_DIR", PROJECT_ROOT / "logs"))

MAX_WORKERS = int(os.environ.get("VFS_WORKERS", "2"))
TIMEOUT_FRAME = int(os.environ.get("VFS_TIMEOUT_FRAME", "600"))
ENABLE_GRID = os.environ.get("VFS_GRID", "1") != "0"

LOG_LEVEL = os.environ.get("VFS_LOG_LEVEL", "INFO")
HOST = os.environ.get("VFS_HOST", "0.0.0.0")
PORT = int(os.environ.get("VFS_PORT", "8700"))


def ensure_dirs() -> None:
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    UPLOAD_TEMP.mkdir(parents=True, exist_ok=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True)


def python_exec() -> str:
    import sys
    return sys.executable