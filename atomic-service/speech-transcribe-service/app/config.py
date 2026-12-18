# -*- coding: utf-8 -*-
"""语音转录微服务 —— 集中配置。

支持通过环境变量覆盖（前缀统一为 STS_ 或沿用原 PV_ 变量以保持兼容）：
  STS_HOST / STS_PORT        HTTP 监听地址与端口（默认 0.0.0.0 / 8600）
  STS_OUTPUT_ROOT            产出物根目录（默认 ./output）
  STS_UPLOAD_TEMP            上传临时目录（默认 ./uploads）
  STS_LOG_DIR                日志目录（默认 ./logs）
  STS_LOG_LEVEL              日志级别（默认 INFO）
  STS_WORKERS                并发线程数（默认 2）
  STS_DISABLE_SUBTITLES      音频模式下跳过字幕优先（内部自动，无需手动设置）
  STS_TIMEOUT_TRANSCRIBE     转录超时秒数（默认 600）
  STS_TRANSCRIBE_ENGINE      转录引擎：funasr=本地(默认) / remote=在线 OpenAI 兼容接口
  STS_MODEL_DIR              本地模型根目录（可选）。指定后 FunASR 优先从该目录
                             读取模型文件（离线可用），未命中才回退联网下载；
                             不指定则保持原有逻辑（下载到 ~/.cache/modelscope）
  STS_MODEL_NAME             FunASR 模型名（可选，默认自动选择 SenseVoiceSmall）
  STS_MODEL_AUTO_DOWNLOAD    未指定 STS_MODEL_DIR 时是否允许联网下载（默认 1）
  PV_ASR_API_URL / PV_ASR_API_KEY / PV_ASR_MODEL / PV_ASR_LANGUAGE
  PV_ASR_TIMEOUT / PV_ASR_RESPONSE_FORMAT / PV_ASR_SENTENCE_GAP_MS
"""
from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

PROCESSORS_DIR = PROJECT_ROOT / "processors"

_TRANSCRIBE_ENGINE = os.environ.get("STS_TRANSCRIBE_ENGINE",
                                    os.environ.get("PV_TRANSCRIBE_ENGINE", "funasr"))
TRANSCRIBE_ENGINE = _TRANSCRIBE_ENGINE

# 转录脚本：根据引擎选择 funasr（本地）或 remote（在线）
TRANSCRIBE_SCRIPT = (
    PROCESSORS_DIR / "transcribe_remote.py"
    if _TRANSCRIBE_ENGINE == "remote"
    else PROCESSORS_DIR / "transcribe_funasr.py"
)

# 允许的视频扩展名
VIDEO_EXTS = {".mp4", ".avi", ".mov", ".mkv", ".flv", ".wmv", ".webm", ".m4v"}

# 允许的音频扩展名（音频直接走 ASR，绕过字幕优先）
AUDIO_EXTS = {".mp3", ".wav", ".flac", ".aac", ".ogg", ".m4a", ".wma", ".amr", ".opus"}

# 全部允许的媒体扩展名
ALLOWED_EXTS = VIDEO_EXTS | AUDIO_EXTS

# 产出物根目录
OUTPUT_ROOT = Path(os.environ.get("STS_OUTPUT_ROOT", PROJECT_ROOT / "output"))
UPLOAD_TEMP = Path(os.environ.get("STS_UPLOAD_TEMP", PROJECT_ROOT / "uploads"))
LOG_DIR = Path(os.environ.get("STS_LOG_DIR", PROJECT_ROOT / "logs"))

# 运行参数
MAX_WORKERS = int(os.environ.get("STS_WORKERS", "1"))
TIMEOUT_TRANSCRIBE = int(os.environ.get("STS_TIMEOUT_TRANSCRIBE", "600"))

# 本地模型目录（可选）：为空表示不指定，走 FunASR 原有下载逻辑
# 注意：此处不能用 Path 规范化，避免在 Windows 上把 "/models" 改写成 "\models"，
#       该变量可能直接来自容器内的 Linux 路径。
_model_dir = (os.environ.get("STS_MODEL_DIR")
              or os.environ.get("FUNASR_MODEL_DIR") or "").strip()
if _model_dir:
    MODEL_DIR = os.path.expanduser(_model_dir)
else:
    # 未配置时默认探测项目内置 models/ 目录（服务同级），命中即用本地模型
    _default_models = PROJECT_ROOT / "models"
    MODEL_DIR = str(_default_models) if _default_models.is_dir() else ""

# FunASR 模型名（为空则由脚本自动选择）
MODEL_NAME = os.environ.get("STS_MODEL_NAME", "").strip()

# 未指定 MODEL_DIR 时是否允许联网下载模型（0=禁止自动下载）
MODEL_AUTO_DOWNLOAD = os.environ.get(
    "STS_MODEL_AUTO_DOWNLOAD", "1").strip() not in ("0", "false", "False", "no", "NO")

# 在线 ASR 配置（PV_TRANSCRIBE_ENGINE=remote 时生效）
ASR_API_URL = os.environ.get("PV_ASR_API_URL", "http://127.0.0.1:58000/v1/audio/transcriptions")
ASR_API_KEY = os.environ.get("PV_ASR_API_KEY", "sk-local-test")
ASR_MODEL = os.environ.get("PV_ASR_MODEL", "")
ASR_LANGUAGE = os.environ.get("PV_ASR_LANGUAGE", "")
ASR_TIMEOUT = int(os.environ.get("PV_ASR_TIMEOUT", "300"))
ASR_RESPONSE_FORMAT = os.environ.get("PV_ASR_RESPONSE_FORMAT", "timestamp_json")
ASR_SENTENCE_GAP_MS = int(os.environ.get("PV_ASR_SENTENCE_GAP_MS", "800"))

# 日志级别
LOG_LEVEL = os.environ.get("STS_LOG_LEVEL", "INFO")

# HTTP 监听
HOST = os.environ.get("STS_HOST", "0.0.0.0")
PORT = int(os.environ.get("STS_PORT", "8600"))


def ensure_dirs() -> None:
    """确保 output/ uploads/ logs/ 目录存在。"""
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    UPLOAD_TEMP.mkdir(parents=True, exist_ok=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True)


def python_exec() -> str:
    import sys
    return sys.executable