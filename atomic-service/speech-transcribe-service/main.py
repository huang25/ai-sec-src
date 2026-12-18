#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""语音转录微服务统一入口。

启动:
  python run.py                # 启动 FastAPI HTTP 服务
  python run.py --port 8600    # 覆盖端口

环境变量:
  STS_HOST / STS_PORT / STS_OUTPUT_ROOT / STS_UPLOAD_TEMP / STS_LOG_DIR
  STS_WORKERS / STS_TIMEOUT_TRANSCRIBE / STS_TRANSCRIBE_ENGINE
  STS_MODEL_DIR / STS_MODEL_NAME / STS_MODEL_AUTO_DOWNLOAD
  PV_ASR_API_URL / PV_ASR_API_KEY / PV_ASR_MODEL / PV_ASR_LANGUAGE
"""
from __future__ import annotations

import os
import sys

from app import config
from app import logger
from app import tasks


def main() -> None:
    config.ensure_dirs()
    logger.setup_logging(config.LOG_DIR, config.LOG_LEVEL)

    restored = tasks.scan_output_dir(config.OUTPUT_ROOT)
    logger.info("语音转录服务启动，从磁盘恢复 %d 个历史任务", restored)
    logger.info("转录引擎: %s | 监听 %s:%s",
                config.TRANSCRIBE_ENGINE, config.HOST, config.PORT)
    if config.TRANSCRIBE_ENGINE != "remote":
        if config.MODEL_DIR:
            exists = "存在" if os.path.isdir(config.MODEL_DIR) else "不存在"
            logger.info("本地模型目录: %s（%s）自动下载=%s",
                        config.MODEL_DIR, exists,
                        "允许" if config.MODEL_AUTO_DOWNLOAD else "禁止")
        else:
            logger.info("本地模型目录: 未指定，使用 FunASR 默认缓存 ~/.cache/modelscope")

    import uvicorn
    from app.http_api import create_app
    app = create_app()
    uvicorn.run(app, host=config.HOST, port=config.PORT)


if __name__ == "__main__":
    sys.path.insert(0, ".")
    main()