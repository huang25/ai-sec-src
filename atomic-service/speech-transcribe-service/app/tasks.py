# -*- coding: utf-8 -*-
"""语音转录微服务 —— 任务状态管理（线程安全，内存 + 磁盘恢复）。

任务状态: pending → processing → done / error
"""
from __future__ import annotations

import json
import os
import re
import threading
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Optional

# 任务表: {id: {...}}
_tasks: dict[str, dict] = {}
_tasks_lock = threading.Lock()

# 目录名格式：ts_YYYYMMDD_HHMMSS_xxxxxx_<title>
_DIR_PATTERN = re.compile(r"^(ts_\d{8}_\d{6}_[0-9a-f]{6})_(.*)$")


def _now_iso() -> str:
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")


# ----------------------------------------------------------------- 磁盘恢复

def _restore_task_from_dir(out_dir: Path) -> dict | None:
    """从产出物目录恢复单个任务信息。

    - 有 transcript.json → 转录完成
    - 目录为空 → 跳过
    """
    m = _DIR_PATTERN.match(out_dir.name)
    if not m:
        return None
    vid_id = m.group(1)
    title = m.group(2)

    tr_path = out_dir / "transcript.json"
    if tr_path.exists():
        return {
            "vid_id": vid_id,
            "status": "done",
            "created_at": "",
            "title": title,
            "output_dir": str(out_dir),
            "error": None,
            "transcript_path": str(tr_path),
            "progress": 100,
            "step": "完成",
            "step_msg": "转录完成（磁盘恢复）",
            "media_type": None,
        }
    # 空目录不算任务
    if not any(out_dir.iterdir()):
        return None
    return {
        "vid_id": vid_id,
        "status": "error",
        "created_at": "",
        "title": title,
        "output_dir": str(out_dir),
        "error": "任务未完成（服务重启前中断）",
        "transcript_path": None,
        "progress": 0,
        "step": None,
        "step_msg": "未完成（磁盘恢复）",
        "media_type": None,
    }


def scan_output_dir(output_root: Path | str) -> int:
    """扫描 output/ 目录，恢复历史任务。返回恢复数量。"""
    output_root = Path(output_root)
    if not output_root.exists():
        return 0
    restored = 0
    with _tasks_lock:
        for item in sorted(output_root.iterdir()):
            if not item.is_dir():
                continue
            info = _restore_task_from_dir(item)
            if info is None:
                continue
            vid_id = info.pop("vid_id")
            if vid_id in _tasks and _tasks[vid_id].get("status") == "processing":
                continue
            _tasks[vid_id] = info
            restored += 1
    return restored


# ----------------------------------------------------------------- 任务 CRUD

def create_task(vid_id: str, title: str) -> str:
    created_at = _now_iso()
    with _tasks_lock:
        _tasks[vid_id] = {
            "status": "pending",
            "created_at": created_at,
            "title": title,
            "output_dir": None,
            "error": None,
            "transcript_path": None,
            "progress": 0,
            "step": None,
            "step_msg": None,
            "media_type": None,
        }
    return created_at


def update_task(vid_id: str, status: str, **extra) -> None:
    with _tasks_lock:
        if vid_id in _tasks:
            _tasks[vid_id].update({"status": status, **extra})


def get_task(vid_id: str) -> Optional[dict]:
    with _tasks_lock:
        task = _tasks.get(vid_id)
        return dict(task) if task else None


def list_tasks() -> list[dict]:
    with _tasks_lock:
        return [
            {
                "id": vid_id,
                "status": t["status"],
                "title": t.get("title"),
                "created_at": t["created_at"],
                "progress": t.get("progress"),
                "step": t.get("step"),
                "step_msg": t.get("step_msg"),
                "media_type": t.get("media_type"),
            }
            for vid_id, t in _tasks.items()
        ]