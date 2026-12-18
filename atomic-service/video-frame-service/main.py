#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""视频抽帧微服务入口。

启动方式:
  python main.py                # 默认 FastAPI 服务

环境变量:
  VFS_HOST / VFS_PORT / VFS_OUTPUT_ROOT / VFS_UPLOAD_TEMP / VFS_LOG_DIR
  VFS_WORKERS / VFS_TIMEOUT_FRAME / VFS_GRID
"""
from __future__ import annotations

import sys

from app import config
from app import logger
from app import tasks


def main() -> None:
    config.ensure_dirs()
    logger.setup_logging(config.LOG_DIR, config.LOG_LEVEL)

    restored = tasks.scan_output_dir(config.OUTPUT_ROOT)
    logger.info("视频抽帧服务启动，从磁盘恢复 %d 个历史任务", restored)
    logger.info("拼图: %s | 监听 %s:%s",
                "开启" if config.ENABLE_GRID else "关闭", config.HOST, config.PORT)

    import uvicorn
    from app.http_api import create_app
    app = create_app()
    uvicorn.run(app, host=config.HOST, port=config.PORT)


if __name__ == "__main__":
    sys.path.insert(0, ".")
    main()