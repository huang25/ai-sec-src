# -*- coding: utf-8 -*-
"""语音转录微服务 —— FastAPI HTTP 接口。

提供：
  POST /api/transcribe/upload   上传媒体文件，异步转录，返回任务 ID
  POST /api/transcribe/local    提交本地路径（需同容器可见），返回任务 ID
  GET  /api/transcribe/{id}     查询任务状态与 transcript.json
  GET  /api/transcribe          列出所有任务
"""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, HTTPException, Query
from pydantic import BaseModel

from . import config
from . import tasks
from . import pipeline


class UploadResponse(BaseModel):
    id: str
    status: str
    title: str
    created_at: str


class StatusResponse(BaseModel):
    id: str
    status: str
    title: Optional[str] = None
    created_at: str
    output_dir: Optional[str] = None
    error: Optional[str] = None
    progress: Optional[int] = None
    step: Optional[str] = None
    step_msg: Optional[str] = None
    media_type: Optional[str] = None
    transcript: Optional[dict] = None


def create_app() -> FastAPI:
    app = FastAPI(
        title="speech-transcribe-service",
        description="语音转录微服务：字幕优先 / FunASR 本地 / 在线 ASR，产出 transcript JSON",
        version="1.0.0",
    )

    @app.post("/api/transcribe/upload", response_model=UploadResponse)
    async def transcribe_upload(
        file: UploadFile = File(...),
        why: str = Query("", description="转录原因（可选）"),
    ):
        """上传媒体文件（视频/音频）并异步转录。

        视频：字幕优先 → FunASR 本地 / 在线 ASR；
        音频：跳过字幕，直接 ASR。服务端自动探测媒体类型。"""
        ext = os.path.splitext(file.filename or "")[1].lower()
        if ext not in config.ALLOWED_EXTS:
            raise HTTPException(400, f"不支持的媒体格式: {ext}，允许: {', '.join(sorted(config.ALLOWED_EXTS))}")

        title = pipeline._sanitize_title(file.filename or "audio")
        vid_id = pipeline.gen_video_id()

        config.ensure_dirs()
        saved_name = f"{vid_id}{ext}"
        media_path = config.UPLOAD_TEMP / saved_name
        with open(media_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        created_at = tasks.create_task(vid_id, title)
        pipeline._get_executor().submit(
            pipeline._run_pipeline, vid_id, str(media_path), title,
            file.filename, why
        )
        return UploadResponse(id=vid_id, status="pending", title=title, created_at=created_at)

    @app.post("/api/transcribe/local", response_model=UploadResponse)
    async def transcribe_local(body: dict):
        """提交本地路径转录（路径需对容器可见，挂载卷内）。"""
        media_path = (body or {}).get("media_path", "")
        why = (body or {}).get("why", "")
        if not media_path:
            raise HTTPException(400, "media_path 必填")
        p = Path(media_path)
        ok, err = pipeline.validate_video(p)
        if not ok:
            raise HTTPException(400, err)
        title = pipeline._sanitize_title(p.name)
        vid_id = pipeline.submit_local(str(p), title, p.name, why)
        task = tasks.get_task(vid_id)
        return UploadResponse(id=vid_id, status="pending", title=title,
                              created_at=task["created_at"])

    @app.get("/api/health")
    async def health():
        """服务健康检查，同时返回模型相关配置，便于排查部署问题。"""
        model_dir = config.MODEL_DIR
        dir_exists = bool(model_dir) and os.path.isdir(model_dir)
        return {
            "status": "ok",
            "engine": config.TRANSCRIBE_ENGINE,
            "model_dir": model_dir or None,
            "model_dir_exists": dir_exists,
            "model_name": config.MODEL_NAME or None,
            "model_auto_download": config.MODEL_AUTO_DOWNLOAD,
            "effective_cache_dir": model_dir or str(
                Path(os.path.expanduser("~")) / ".cache" / "modelscope"),
        }

    @app.get("/api/transcribe/{vid_id}", response_model=StatusResponse)
    async def get_status(vid_id: str):
        """查询转录任务状态与 transcript 结果。"""
        task = tasks.get_task(vid_id)
        if not task:
            raise HTTPException(404, f"任务 ID 不存在: {vid_id}")

        response = StatusResponse(
            id=vid_id,
            status=task["status"],
            title=task.get("title"),
            created_at=task["created_at"],
            output_dir=task.get("output_dir"),
            error=task.get("error"),
            progress=task.get("progress"),
            step=task.get("step"),
            step_msg=task.get("step_msg"),
            media_type=task.get("media_type"),
        )
        if task["status"] == "done":
            tr_path = task.get("transcript_path")
            if tr_path and os.path.exists(tr_path):
                with open(tr_path, "r", encoding="utf-8") as f:
                    response.transcript = json.load(f)
        return response

    @app.get("/api/transcribe")
    async def list_tasks():
        """列出所有转录任务。"""
        items = tasks.list_tasks()
        return {"total": len(items), "transcribes": items}

    return app