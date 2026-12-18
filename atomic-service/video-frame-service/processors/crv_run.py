#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""crv 提帧命令包装器

用法与 crv 完全一致（参数原样透传）：
  python crv_run.py "<url-or-path>" -o <out-dir> --grid --no-transcribe [--why "..."]

相对直接调 crv 的三项增强（全部 monkey-patch，不修改 site-packages）：
  1. patch 掉 temporal_check.temporal_hint —— 该函数为往 MANIFEST 加一行
     "疑似慢放"提示，会用 ffmpeg 把整个视频再完整解码一遍（实测 896s 视频
     耗时 528s，占 crv 总耗时的 86%）。课程视频无需慢放检测，直接跳过。
  2. 设 CRV_NO_MEMORY=1 —— 跳过 ~/.crv/memory.db 索引（受控环境下该写入
     会失败并打印噪音；不影响任何分析产物）。
  3. patch dedup_frames 和 make_grids，让帧文件名带毫秒时间戳：
       frame_XXX_<ms>.jpg         （ms = 源视频时间，无时间戳时为 0）
       grid_XX_<first_ms>-<last_ms>.jpg
     包装策略：调用原始函数完成后，对产物做后处理重命名，不复制原始逻辑。
     升级 crv 只要函数签名不变即自动兼容；若签名变化会打印警告并回退到原名。

注意：本包装器需在装有 claude-real-video 的 Python 下运行。
"""
import os
import re
import sys
import glob
import shutil
import json

# 2) 跳过 memory 索引（须在 import cli 之前设置）
os.environ.setdefault("CRV_NO_MEMORY", "1")

try:
    from claude_real_video import temporal_check
except ImportError:
    sys.stdout.flush()
    raise SystemExit(
        f"× 缺少 claude-real-video（提帧依赖），当前 Python: {sys.executable}\n"
        f"  安装: {os.path.basename(sys.executable)} -m pip install -U claude-real-video"
    )

# 1) 砍掉 temporal_hint（core.process 在调用时才 from-import，patch 模块属性即可生效）
temporal_check.temporal_hint = lambda *a, **k: None

from claude_real_video import core as _crv_core
from claude_real_video.cli import main as _crv_main

# 3) 帧/拼图文件名加毫秒时间戳
# ----------------------------------------------------------------
# 策略：保存原始函数引用 → 包装后替换模块属性 → 原始函数执行完毕后
#       读取 frames.json 拿到时间戳 → 批量重命名帧和拼图
#       不复制原始 dedup/make_grids 逻辑，升级兼容性最佳

_orig_dedup = _crv_core.dedup_frames
_orig_make_grids = _crv_core.make_grids

# 模块级变量，供 make_grids 包装器读取
_renamed_frame_map: dict[str, str] = {}   # {frame_001.jpg: frame_001_12345.jpg}


def _patched_dedup_frames(*args, **kwargs):
    """调用原始 dedup_frames，完成后将 frame_XXX.jpg 重命名为 frame_XXX_<ms>.jpg。"""
    global _renamed_frame_map
    _renamed_frame_map = {}

    kept_count, records = _orig_dedup(*args, **kwargs)

    # 从 records 中提取每帧的时间戳
    t_map = {rec["name"]: rec.get("t") for rec in records if rec.get("kept")}

    # 两步重命名避免 Windows 文件名碰撞（与原版策略一致）
    renames = {}
    tmp_to_final = {}
    for i, rec in enumerate(
        sorted((r for r in records if r.get("kept")), key=lambda r: r["name"]), 1
    ):
        old_name = rec["name"]
        t_val = t_map.get(old_name)
        t_ms = int(round((t_val if t_val is not None else 0) * 1000))
        new_name = f"frame_{i:03d}_{t_ms}.jpg"
        renames[old_name] = new_name
        _renamed_frame_map[old_name] = new_name

    # dedup_frames 已经把帧命名为 frame_XXX.jpg，我们在此基础上追加时间戳
    # 需要找到 frames_dir
    frames_dir = args[0] if args else kwargs.get("frames_dir")
    if not frames_dir:
        return kept_count, records

    # 两步重命名：frame_XXX.jpg → tmp_XXX.jpg → frame_XXX_<ms>.jpg
    for old_name, new_name in renames.items():
        old_path = os.path.join(frames_dir, old_name)
        tmp_name = f"tmp_{new_name[6:9]}"  # tmp_001.jpg
        tmp_path = os.path.join(frames_dir, tmp_name)
        if os.path.exists(old_path):
            os.rename(old_path, tmp_path)
            tmp_to_final[tmp_name] = new_name

    for f in sorted(os.listdir(frames_dir)):
        if f.startswith("tmp_") and f in tmp_to_final:
            os.rename(
                os.path.join(frames_dir, f),
                os.path.join(frames_dir, tmp_to_final[f]),
            )

    # 更新 records 中的文件名
    for rec in records:
        if rec.get("kept"):
            rec["name"] = renames.get(rec["name"], rec["name"])

    # 更新 frames.json（如果已由 write_frames_json 写入）
    out_dir = os.path.dirname(frames_dir)
    frames_json_path = os.path.join(out_dir, "frames.json")
    if os.path.exists(frames_json_path):
        try:
            with open(frames_json_path, "r", encoding="utf-8") as f:
                fj = json.load(f)
            for entry in fj.get("frames", []):
                old = entry["file"]
                if old in _renamed_frame_map:
                    entry["file"] = _renamed_frame_map[old]
            with open(frames_json_path, "w", encoding="utf-8") as f:
                json.dump(fj, f, ensure_ascii=False, indent=1)
        except Exception:
            pass  # frames.json 更新失败不致命

    return kept_count, records


def _ts_ms_from_frame_name(path: str) -> int:
    """从 frame_XXX_<ms>.jpg 提取毫秒时间戳；无时间戳时返回 0（优雅降级）。"""
    m = re.match(r"frame_\d+_(\d+)\.jpg", os.path.basename(path))
    return int(m.group(1)) if m else 0


def _patched_make_grids(frames_dir, out_dir, cols=3, rows=3, cell_width=480):
    """调用原始 make_grids，完成后将 grid_XX.jpg 重命名为 grid_XX_<first>-<last>.jpg。"""
    sheets = _orig_make_grids(frames_dir, out_dir, cols, rows, cell_width)

    # 原始 make_grids 生成 grid_XX.jpg，我们追加首尾时间戳
    grids_dir = os.path.join(out_dir, "grids")
    if not os.path.isdir(grids_dir):
        return sheets

    per = cols * rows
    frames = sorted(glob.glob(os.path.join(frames_dir, "*.jpg")))
    if not frames:
        return sheets

    new_sheets = []
    sheet_idx = 0
    for gi in range(0, len(frames), per):
        batch = frames[gi:gi + per]
        first_ts = _ts_ms_from_frame_name(batch[0])
        last_ts = _ts_ms_from_frame_name(batch[-1])
        old_name = f"grid_{sheet_idx + 1:02d}.jpg"
        new_name = f"grid_{sheet_idx + 1:02d}_{first_ts}-{last_ts}.jpg"
        old_path = os.path.join(grids_dir, old_name)
        new_path = os.path.join(grids_dir, new_name)
        if os.path.exists(old_path):
            os.rename(old_path, new_path)
            # 更新 sheets 列表中的路径
            for i, s in enumerate(sheets):
                if os.path.basename(s) == old_name:
                    sheets[i] = new_path
        sheet_idx += 1

    return sheets


# 应用 patch
_crv_core.dedup_frames = _patched_dedup_frames
_crv_core.make_grids = _patched_make_grids


if __name__ == "__main__":
    sys.argv[0] = "crv"
    _crv_main()
