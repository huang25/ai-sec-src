# -*- coding: utf-8 -*-
"""视频抽帧微服务 —— FastAPI HTTP 接口。

提供：
  POST /api/frames/upload   上传视频，异步抽帧 + 拼图，返回任务 ID
  POST /api/frames/local    提交本地路径（需对容器可见），返回任务 ID
  GET  /api/frames/{id}     查询任务状态与产物清单
  GET  /api/frames          列出所有任务
  GET  /api/frames/{id}/download
                             下载产物 zip 包（frames/ grids/ frames.json
                             MANIFEST.txt，zip 内含任务目录前缀）
  GET  /api/frames/{id}/download/file/{path}
                             下载产物内的单个文件（frames.json / MANIFEST.txt）
"""
from __future__ import annotations

import io
import json
import os
import shutil
import zipfile
from pathlib import Path, PurePosixPath
from typing import Optional

from fastapi import FastAPI, UploadFile, File, HTTPException, Query
from fastapi.responses import StreamingResponse, FileResponse
from pydantic import BaseModel

from . import config
from . import tasks
from . import pipeline


class UploadResponse(BaseModel):
    id: str
    status: str
    title: str
    created_at: str


class FrameInfo(BaseModel):
    frames: int = 0
    grids: int = 0
    files: list[str] = []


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
    frames: Optional[FrameInfo] = None


def _collect_frame_info(out_dir: Path) -> FrameInfo:
    """统计抽帧产物：frames/ 与 grids/ 下的文件数及清单。"""
    frames_dir = out_dir / "frames"
    grids_dir = out_dir / "grids"
    frames = sorted(f.name for f in frames_dir.glob("*.jpg")) if frames_dir.exists() else []
    grids = sorted(f.name for f in grids_dir.glob("*.jpg")) if grids_dir.exists() else []
    return FrameInfo(
        frames=len(frames),
        grids=len(grids),
        files=[f"frames/{x}" for x in frames] + [f"grids/{x}" for x in grids],
    )


def create_app() -> FastAPI:
    app = FastAPI(
        title="video-frame-service",
        description="视频抽帧微服务：crv 提帧 + 3×3 拼图，产出 frames/grids 与 frames.json",
        version="1.0.0",
    )

    @app.post("/api/frames/upload", response_model=UploadResponse)
    async def frames_upload(
        file: UploadFile = File(...),
        why: str = Query("", description="抽帧原因（可选）"),
    ):
        """上传视频文件并异步抽帧。"""
        ext = os.path.splitext(file.filename or "")[1].lower()
        if ext not in config.ALLOWED_EXTS:
            raise HTTPException(400, f"不支持的视频格式: {ext}，允许: {', '.join(sorted(config.ALLOWED_EXTS))}")

        title = pipeline._sanitize_title(file.filename or "video")
        vid_id = pipeline.gen_video_id()

        config.ensure_dirs()
        saved_name = f"{vid_id}{ext}"
        video_path = config.UPLOAD_TEMP / saved_name
        with open(video_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        created_at = tasks.create_task(vid_id, title)
        pipeline._get_executor().submit(
            pipeline._run_pipeline, vid_id, str(video_path), title,
            file.filename, why
        )
        return UploadResponse(id=vid_id, status="pending", title=title, created_at=created_at)

    @app.post("/api/frames/local", response_model=UploadResponse)
    async def frames_local(body: dict):
        """提交本地路径抽帧（路径需对容器可见，挂载卷内）。"""
        video_path = (body or {}).get("video_path", "")
        why = (body or {}).get("why", "")
        if not video_path:
            raise HTTPException(400, "video_path 必填")
        p = Path(video_path)
        ok, err = pipeline.validate_video(p)
        if not ok:
            raise HTTPException(400, err)
        title = pipeline._sanitize_title(p.name)
        vid_id = pipeline.submit_local(str(p), title, p.name, why)
        task = tasks.get_task(vid_id)
        return UploadResponse(id=vid_id, status="pending", title=title,
                              created_at=task["created_at"])

    @app.get("/api/frames/{vid_id}", response_model=StatusResponse)
    async def get_status(vid_id: str):
        """查询抽帧任务状态与产物清单。"""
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
        )
        if task["status"] == "done" and task.get("output_dir"):
            response.frames = _collect_frame_info(Path(task["output_dir"]))
        return response

    @app.get("/api/frames/{vid_id}/download")
    async def download_artifacts(vid_id: str):
        """下载任务产物 zip 包（frames/ grids/ frames.json MANIFEST.txt）。

        zip 内含一层任务目录前缀（vf_..._title/frames/xxx.jpg），
        解压后即为完整的产物目录结构。
        """
        task = tasks.get_task(vid_id)
        if not task:
            raise HTTPException(404, f"任务 ID 不存在: {vid_id}")
        if task["status"] != "done":
            raise HTTPException(409, f"任务未完成 (当前状态: {task['status']}，完成后才可下载)")
        out_dir = task.get("output_dir")
        if not out_dir or not Path(out_dir).is_dir():
            raise HTTPException(404, f"产物目录不存在: {out_dir}")

        buf = io.BytesIO()
        root = Path(out_dir)
        allowed_top = {"frames", "grids", "frames.json", "MANIFEST.txt"}
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
            for item in sorted(root.rglob("*")):
                if not item.is_file():
                    continue
                rel = item.relative_to(root)
                if rel.parts[0] not in allowed_top:
                    continue
                zf.write(item, arcname=str(PurePosixPath(root.name) / rel.as_posix()))
        buf.seek(0)
        if buf.getbuffer().nbytes == 0:
            raise HTTPException(404, "产物目录为空，无可下载文件")
        return StreamingResponse(
            buf,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{vid_id}_artifacts.zip"'},
        )

    @app.get("/api/frames/{vid_id}/download/file/{file_path:path}")
    async def download_single_file(vid_id: str, file_path: str):
        """下载产物内的单个文件（白名单：frames.json / MANIFEST.txt）。"""
        task = tasks.get_task(vid_id)
        if not task:
            raise HTTPException(404, f"任务 ID 不存在: {vid_id}")
        if task["status"] != "done":
            raise HTTPException(409, f"任务未完成 (当前状态: {task['status']}，完成后才可下载)")
        out_dir = task.get("output_dir")
        if not out_dir or not Path(out_dir).is_dir():
            raise HTTPException(404, f"产物目录不存在: {out_dir}")

        # 白名单校验（防路径穿越）
        if file_path not in ("frames.json", "MANIFEST.txt"):
            raise HTTPException(400, f"不允许下载该文件: {file_path}（仅支持 frames.json / MANIFEST.txt）")
        target = Path(out_dir) / file_path
        if not target.is_file():
            raise HTTPException(404, f"文件不存在: {file_path}")
        return FileResponse(target, filename=file_path)

    @app.get("/api/frames")
    async def list_tasks():
        """列出所有抽帧任务。"""
        items = tasks.list_tasks()
        return {"total": len(items), "frames": items}

    return app