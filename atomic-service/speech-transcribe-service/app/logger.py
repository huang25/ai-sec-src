# -*- coding: utf-8 -*-
"""语音转录微服务 —— 统一日志模块（服务级 + 任务级）。"""
from __future__ import annotations

import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

_SAFE_FORMAT = "%(asctime)s | %(levelname)-7s | %(message)s"
_DATEFMT = "%Y-%m-%d %H:%M:%S"

_service_logger: logging.Logger | None = None


def _safe_stream():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    return sys.stderr


def setup_logging(log_dir: Path | None = None, level: str = "INFO") -> logging.Logger:
    """初始化服务级 logger（幂等）。输出控制台 + <log_dir>/server.log。"""
    global _service_logger
    if _service_logger is not None:
        return _service_logger

    logger = logging.getLogger("sts")
    logger.setLevel(getattr(logging, level.upper(), logging.INFO))
    logger.propagate = False

    console = logging.StreamHandler(_safe_stream())
    console.setFormatter(logging.Formatter(_SAFE_FORMAT, datefmt=_DATEFMT))
    logger.addHandler(console)

    if log_dir is not None:
        try:
            log_dir = Path(log_dir)
            log_dir.mkdir(parents=True, exist_ok=True)
            fh = RotatingFileHandler(
                log_dir / "server.log",
                maxBytes=10 * 1024 * 1024,
                backupCount=3,
                encoding="utf-8",
            )
            fh.setFormatter(logging.Formatter(_SAFE_FORMAT, datefmt=_DATEFMT))
            logger.addHandler(fh)
        except Exception as e:
            logger.warning(f"日志文件初始化失败，仅输出到控制台: {e}")

    _service_logger = logger
    return logger


def get_logger() -> logging.Logger:
    if _service_logger is None:
        return setup_logging()
    return _service_logger


def info(msg, *args, **kwargs):
    get_logger().info(msg, *args, **kwargs)


def warning(msg, *args, **kwargs):
    get_logger().warning(msg, *args, **kwargs)


def error(msg, *args, **kwargs):
    get_logger().error(msg, *args, **kwargs)


def debug(msg, *args, **kwargs):
    get_logger().debug(msg, *args, **kwargs)


def task_logger(vid_id: str, out_dir: Path | str | None = None,
                level: str = "INFO") -> logging.Logger:
    """返回绑定任务的 logger，日志写入 <out_dir>/tasks/<vid_id>.log。"""
    name = f"sts.task.{vid_id}"
    tlog = logging.getLogger(name)
    tlog.setLevel(getattr(logging, level.upper(), logging.INFO))
    tlog.propagate = True

    if out_dir is not None and not getattr(tlog, "_sts_task_handler", False):
        try:
            out_dir = Path(out_dir)
            task_dir = out_dir / "tasks"
            task_dir.mkdir(parents=True, exist_ok=True)
            fh = RotatingFileHandler(
                task_dir / f"{vid_id}.log",
                maxBytes=5 * 1024 * 1024,
                backupCount=2,
                encoding="utf-8",
            )
            fh.setFormatter(logging.Formatter(_SAFE_FORMAT, datefmt=_DATEFMT))
            tlog.addHandler(fh)
            tlog._sts_task_handler = True
        except Exception as e:
            get_logger().warning(f"任务日志文件初始化失败: {e}")

    return tlog