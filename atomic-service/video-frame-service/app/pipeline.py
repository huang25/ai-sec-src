# -*- coding: utf-8 -*-
"""视频抽帧微服务 —— 处理流水线。

异步处理单个视频的抽帧 + 拼图：
  1. crv 提帧（等间隔截图 → 场景去重 → 帧名带毫秒时间戳）
  2. 3×3 拼图（可选）

产出: frames/*.jpg, grids/*.jpg, frames.json, MANIFEST.txt
"""
from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from . import config
from . import tasks
from . import logger

_executor: ThreadPoolExecutor | None = None


def _get_executor() -> ThreadPoolExecutor:
    global _executor
    if _executor is None:
        _executor = ThreadPoolExecutor(max_workers=config.MAX_WORKERS)
    return _executor


def _sanitize_title(filename: str) -> str:
    name = os.path.splitext(filename)[0]
    name = re.sub(r'[\\/:*?"<>|\s]+', "_", name)
    return name[:80].strip("_") or "video"


def _find_output_dir(vid_id: str, title: str) -> Path:
    safe_title = _sanitize_title(title)
    return config.OUTPUT_ROOT / f"{vid_id}_{safe_title}"


def gen_video_id() -> str:
    return f"vf_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"


def validate_video(path: Path) -> tuple[bool, str]:
    if not path.exists():
        return False, f"视频文件不存在: {path}"
    ext = path.suffix.lower()
    if ext not in config.ALLOWED_EXTS:
        return False, f"不支持的视频格式: {ext}，允许: {', '.join(sorted(config.ALLOWED_EXTS))}"
    return True, ""


def _run_streaming(cmd: list[str], log: logging.Logger, vid_id: str,
                   timeout: int, step_label: str) -> int:
    """流式运行子进程，实时转发输出到任务日志。"""
    log.info("[%s] 启动子进程: %s", step_label, " ".join(cmd[:3]) + " ...")
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.rstrip()
            if line:
                log.info("[%s] %s", step_label, line)
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        log.error("[%s] 子进程超时 (%ds)，已终止", step_label, timeout)
        raise RuntimeError(f"{step_label}超时 ({timeout}s)")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
    return proc.returncode


def _run_pipeline(vid_id: str, video_path: str, title: str,
                  original_filename: str, why: str = ""):
    out_dir = config.OUTPUT_ROOT / f"{vid_id}_{_sanitize_title(title)}"
    out_dir.mkdir(parents=True, exist_ok=True)

    log = logger.task_logger(vid_id, out_dir)
    logger.info("开始抽帧任务 %s | 标题: %s | 源文件: %s",
                vid_id, title, original_filename)

    try:
        tasks.update_task(vid_id, "processing", output_dir=str(out_dir))
        py = config.python_exec()

        # 构建 crv 提帧命令（--grid 生成拼图，--no-transcribe 只抽帧）
        crv_cmd = [
            py, str(config.CRV_RUN),
            str(video_path), "-o", str(out_dir),
            "--no-transcribe",
        ]
        if config.ENABLE_GRID:
            crv_cmd.append("--grid")
        if why:
            crv_cmd += ["--why", why]

        log.info("[%s] 开始提帧", "提帧")
        rc = _run_streaming(crv_cmd, log, vid_id, config.TIMEOUT_FRAME, "提帧")
        if rc != 0:
            log.error("提帧失败: 退出码 %d", rc)
            raise RuntimeError(f"提帧失败 (退出码 {rc})")

        # 校验产物
        frames_json = out_dir / "frames.json"
        if not frames_json.exists():
            raise RuntimeError("frames.json 未生成")
        log.info("[%s] 提帧完成", "完成")

        tasks.update_task(vid_id, "done", progress=100, step="完成",
                          step_msg="抽帧完成", frames_path=str(frames_json))
        log.info("[%s] 任务完成: %s", "完成", frames_json)

    except Exception as e:
        tasks.update_task(vid_id, "error", progress=None, step=None,
                          step_msg=None, error=str(e))
        log.error("任务失败: %s", e, exc_info=True)
    finally:
        # 清理上传临时文件（本地路径模式不清理原文件）
        try:
            if video_path and os.path.exists(video_path):
                Path(video_path).unlink(missing_ok=True)
        except Exception:
            pass


def submit(video_path: str, title: str, original_filename: str,
           why: str = "") -> str:
    """提交抽帧任务（上传模式，完成后清理临时文件）。"""
    vid_id = gen_video_id()
    tasks.create_task(vid_id, title)
    _get_executor().submit(_run_pipeline, vid_id, video_path, title,
                           original_filename, why)
    return vid_id


def submit_local(video_path: str, title: str, original_filename: str,
                 why: str = "") -> str:
    """提交本地路径抽帧任务（复制到 uploads，避免删除原文件）。"""
    config.ensure_dirs()
    ext = Path(video_path).suffix
    vid_id = gen_video_id()
    temp_path = str(config.UPLOAD_TEMP / f"{vid_id}{ext}")
    shutil.copy2(video_path, temp_path)

    tasks.create_task(vid_id, title)
    _get_executor().submit(_run_pipeline, vid_id, temp_path, title,
                           original_filename, why)
    return vid_id