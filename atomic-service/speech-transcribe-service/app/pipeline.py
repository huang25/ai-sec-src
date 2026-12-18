# -*- coding: utf-8 -*-
"""语音转录微服务 —— 处理流水线。

异步处理单个视频/音频的语音转录：
  1. 字幕优先（附加字幕 / 内嵌字幕）
  2. 无字幕时 ASR（FunASR 本地 / 在线 OpenAI 兼容接口）

HTTP API 提交任务到线程池，产出 transcript.json / transcript.txt。
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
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


# ----------------------------------------------------------------- 辅助

def _sanitize_title(filename: str) -> str:
    name = os.path.splitext(filename)[0]
    name = re.sub(r'[\\/:*?"<>|\s]+', "_", name)
    return name[:80].strip("_") or "audio"


def _find_output_dir(vid_id: str, title: str) -> Path:
    safe_title = _sanitize_title(title)
    return config.OUTPUT_ROOT / f"{vid_id}_{safe_title}"


def gen_video_id() -> str:
    return f"ts_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"


# ----------------------------------------------------------------- 媒体类型探测

def detect_media_type(path: str) -> str:
    """探测媒体类型：'video' / 'audio'。

    双轨判定，优先流内容探测，失败时回退扩展名：
      1. ffprobe 探测实际存在的流 —— 最可靠（能识别伪装成 mp4 的
         纯音频文件、或 .mp4 扩展名的 m4a 等）
      2. 扩展名回退 —— ffprobe 不可用/探测失败时兜底
    """
    # 轨道 1：ffprobe 流探测
    try:
        r = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries",
             "stream=codec_type", "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, timeout=30,
        )
        codec_types = [l.strip() for l in r.stdout.splitlines() if l.strip()]
        if codec_types:
            if "video" in codec_types:
                return "video"
            if "audio" in codec_types:
                return "audio"
    except Exception:
        pass  # ffprobe 不可用/超时，走扩展名回退

    # 轨道 2：扩展名回退
    ext = Path(path).suffix.lower()
    if ext in config.AUDIO_EXTS:
        return "audio"
    return "video"


def validate_video(path: Path) -> tuple[bool, str]:
    """校验媒体文件（视频或音频均可）。"""
    if not path.exists():
        return False, f"媒体文件不存在: {path}"
    ext = path.suffix.lower()
    if ext not in config.ALLOWED_EXTS:
        return False, f"不支持的媒体格式: {ext}，允许: {', '.join(sorted(config.ALLOWED_EXTS))}"
    return True, ""


# ----------------------------------------------------------------- 子进程

def _child_env() -> dict[str, str]:
    """构建子进程环境，注入 ASR 配置供 transcribe_remote.py 读取。"""
    env = dict(os.environ)
    env["PV_TRANSCRIBE_ENGINE"] = config.TRANSCRIBE_ENGINE

    # 本地模型目录：让子进程与下载缓存都使用统一位置
    if config.MODEL_DIR:
        env["STS_MODEL_DIR"] = config.MODEL_DIR
        env.setdefault("MODELSCOPE_CACHE", config.MODEL_DIR)
        env.setdefault("HF_HOME", os.path.join(config.MODEL_DIR, "huggingface"))
        if not config.MODEL_AUTO_DOWNLOAD:
            # 禁止联网下载：模型缺失时直接失败，避免静默拉取
            env["MODELSCOPE_OFFLINE"] = "1"
            env["HF_HUB_OFFLINE"] = "1"
            env["TRANSFORMERS_OFFLINE"] = "1"

    if config.TRANSCRIBE_ENGINE == "remote":
        env["PV_ASR_API_URL"] = config.ASR_API_URL
        env["PV_ASR_API_KEY"] = config.ASR_API_KEY
        if config.ASR_MODEL:
            env["PV_ASR_MODEL"] = config.ASR_MODEL
        if config.ASR_LANGUAGE:
            env["PV_ASR_LANGUAGE"] = config.ASR_LANGUAGE
        env["PV_ASR_TIMEOUT"] = str(config.ASR_TIMEOUT)
        env["PV_ASR_RESPONSE_FORMAT"] = config.ASR_RESPONSE_FORMAT
        env["PV_ASR_SENTENCE_GAP_MS"] = str(config.ASR_SENTENCE_GAP_MS)
    return env


def _run_streaming(cmd: list[str], log: logging.Logger, vid_id: str,
                   timeout: int, step_label: str) -> int:
    """流式运行子进程，实时转发 stdout/stderr 到任务日志。"""
    log.info("[%s] 启动子进程: %s", step_label, " ".join(cmd[:3]) + " ...")
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        env=_child_env(),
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


def _read_transcript_progress(out_dir: Path) -> dict | None:
    prog_path = Path(out_dir) / "transcript_progress.json"
    if not prog_path.exists():
        return None
    try:
        with open(prog_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def _monitor_transcript_progress(vid_id: str, out_dir: Path, log: logging.Logger,
                                 stop_event: threading.Event) -> None:
    """后台线程：读取 transcript_progress.json 更新任务进度。"""
    phase_map = {
        "audio_extract": (20, "转录：提取音频"),
        "model_load": (40, "转录：加载模型"),
        "transcribing": (60, "转录：识别中"),
        "done": (100, "转录完成"),
    }
    while not stop_event.wait(2.0):
        prog = _read_transcript_progress(out_dir)
        if not prog:
            continue
        phase = prog.get("phase", "")
        status = prog.get("status", "")
        detail = prog.get("detail", "")
        if phase not in phase_map:
            continue
        overall, msg = phase_map[phase]
        if status == "error":
            tasks.update_task(vid_id, "processing", progress=overall,
                              step="transcribe", step_msg=f"转录异常：{detail or '未知错误'}")
            break
        elif status == "done":
            tasks.update_task(vid_id, "processing", progress=100,
                              step="转录完成", step_msg="转录完成")
            break
        elif status == "processing":
            tasks.update_task(vid_id, "processing", progress=overall,
                              step="transcribe", step_msg=msg)


# ----------------------------------------------------------------- 流水线

def _run_pipeline(vid_id: str, media_path: str, title: str,
                  original_filename: str, why: str = ""):
    out_dir = _find_output_dir(vid_id, title)
    out_dir.mkdir(parents=True, exist_ok=True)

    log = logger.task_logger(vid_id, out_dir)
    logger.info("开始转录任务 %s | 标题: %s | 源文件: %s",
                vid_id, title, original_filename)

    try:
        tasks.update_task(vid_id, "processing", output_dir=str(out_dir))
        py = config.python_exec()

        # 媒体类型探测：video=字幕优先+ASR（原逻辑）；audio=绕过字幕直接 ASR
        media_type = detect_media_type(media_path)
        tasks.update_task(vid_id, "processing", media_type=media_type)
        log.info("媒体类型: %s（%s）",
                  media_type,
                  "音频 → 绕过字幕，直接 ASR" if media_type == "audio"
                  else "视频 → 字幕优先，无字幕时 ASR")

        # 清理旧进度文件
        t_prog = out_dir / "transcript_progress.json"
        if t_prog.exists():
            t_prog.unlink(missing_ok=True)

        # 构建转录命令（与 transcribe_* 脚本用法一致）
        trans_cmd = [
            py, str(config.TRANSCRIBE_SCRIPT),
            str(media_path), str(out_dir),
        ]
        # 音频无字幕轨道/字幕文件语义，直接跳过字幕查找，省去两次 ffmpeg/ffprobe 调用
        if media_type == "audio":
            trans_cmd.append("--no-subtitles")
        # 本地 FunASR 独有参数：模型目录 / 模型名（remote 引擎不支持）
        if config.TRANSCRIBE_ENGINE != "remote":
            if config.MODEL_DIR:
                trans_cmd.extend(["--model-dir", config.MODEL_DIR])
            if config.MODEL_NAME:
                trans_cmd.extend(["--model", config.MODEL_NAME])
        stop_monitor = threading.Event()
        monitor = threading.Thread(
            target=_monitor_transcript_progress,
            args=(vid_id, out_dir, log, stop_monitor),
            daemon=True,
        )
        monitor.start()
        try:
            retcode = _run_streaming(trans_cmd, log, vid_id,
                                     config.TIMEOUT_TRANSCRIBE, "转录")
        finally:
            stop_monitor.set()
            monitor.join(timeout=3)

        if retcode != 0:
            log.error("转录失败: 退出码 %d", retcode)
            raise RuntimeError(f"转录失败 (退出码 {retcode})")

        # 校验产物
        tr_path = out_dir / "transcript.json"
        if not tr_path.exists():
            raise RuntimeError("transcript.json 未生成")
        log.info("[%s] 转录完成", "完成")

        tasks.update_task(vid_id, "done", progress=100, step="完成",
                          step_msg="转录完成", transcript_path=str(tr_path))
        log.info("[%s] 任务完成: %s", "完成", tr_path)

    except Exception as e:
        tasks.update_task(vid_id, "error", progress=None, step=None,
                          step_msg=None, error=str(e))
        log.error("任务失败: %s", e, exc_info=True)
    finally:
        # 清理上传临时文件（本地路径模式不清理原文件）
        try:
            if media_path and os.path.exists(media_path):
                Path(media_path).unlink(missing_ok=True)
        except Exception:
            pass


# ----------------------------------------------------------------- 提交接口

def submit(media_path: str, title: str, original_filename: str,
           why: str = "") -> str:
    """提交转录任务（上传文件模式，完成后自动清理临时文件）。"""
    vid_id = gen_video_id()
    tasks.create_task(vid_id, title)
    _get_executor().submit(_run_pipeline, vid_id, media_path, title,
                           original_filename, why)
    return vid_id


def submit_local(media_path: str, title: str, original_filename: str,
                 why: str = "") -> str:
    """提交本地路径转录任务（复制到 uploads，避免删除原文件）。"""
    config.ensure_dirs()
    ext = Path(media_path).suffix
    vid_id = gen_video_id()
    temp_path = str(config.UPLOAD_TEMP / f"{vid_id}{ext}")
    shutil.copy2(media_path, temp_path)

    tasks.create_task(vid_id, title)
    _get_executor().submit(_run_pipeline, vid_id, temp_path, title,
                           original_filename, why)
    return vid_id