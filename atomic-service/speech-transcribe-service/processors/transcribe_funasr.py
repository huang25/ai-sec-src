#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""FunASR 转录脚本（字幕优先 / FunASR ASR）。

流程（字幕优先，FunASR 识别）：
  1. 附加字幕：本地视频同目录下的 <name>.srt / <name>.vtt
  2. 内嵌字幕：ffmpeg 提取第一条字幕轨道
  3. 无字幕时：ffmpeg 提取 16kHz 单声道 wav → FunASR AutoModel 识别

FunASR 直接在脚本进程内加载模型（无需启动独立服务），自动检测 GPU/CPU：
  - GPU 可用（CUDA / MPS）：使用 GPU 加速推理
  - 仅 CPU：使用 CPU 推理（SenseVoiceSmall 非自回归架构，CPU 也很快）

模型自动选择（可用 --model 覆盖）：
  - SenseVoiceSmall（默认）：234M 参数，非自回归，极快，内置标点/情感/事件，
    CER ~2-3%，CPU 友好，GPU 进一步加速
  - Paraformer-large：~220M 参数，CER 1.95%，精度最高但较慢，GPU 推荐
  - paraformer-zh：~68M 参数，轻量纯 CPU，CER 3.73%（ID 已切换为 online 版）

输出：
  - transcript.txt  （纯文本，一段一行）
  - transcript.json ({"segments": [{"start": s, "end": s, "text": str}]})
  - 更新 MANIFEST.txt

依赖：
  - funasr（pip install -U funasr）
  - GPU 推理需要 CUDA 版 PyTorch
    （pip install torch --index-url https://download.pytorch.org/whl/cu121）
  - 未指定本地模型目录时，首次运行自动从 ModelScope 下载模型到 ~/.cache/modelscope/

本地模型目录（离线部署）：
  --model-dir <dir>（或环境变量 STS_MODEL_DIR / FUNASR_MODEL_DIR）指定模型根目录，
  脚本会优先在其中查找模型本体 / VAD / 标点模型，找到就直接从本地加载，不再联网下载；
  找不到时回退原逻辑（按 ModelScope ID 下载），并把下载缓存指向该目录。
  支持的目录布局（任一命中即可）：
    <dir>/<模型名>/...                       例：<dir>/SenseVoiceSmall/model.pt
    <dir>/<模型ID>/...                       例：<dir>/iic/SenseVoiceSmall/...
    <dir>/hub/models/iic/<模型名>/...        ModelScope 1.x 缓存布局
    <dir>/models/iic/<模型名>/...            ModelScope 旧缓存布局
    <dir> 本身即模型目录（含 config.yaml / model.pt 等）

用法：
  python transcribe_funasr.py <video-or-url> <crv-out-dir>
  python transcribe_funasr.py <video-or-url> <crv-out-dir> --vad-segment-ms 10000
  python transcribe_funasr.py <video-or-url> <crv-out-dir> --model paraformer-large
  python transcribe_funasr.py <video-or-url> <crv-out-dir> --device cuda:0
  python transcribe_funasr.py <video-or-url> <crv-out-dir> --model-dir /models
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time

# Windows 下 stdout/stderr 编码降级
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass

# ---------------------------------------------------------------- 复用共享函数
# 共享函数（字幕解析、转录输出、环境自检）来自 transcribe_common
from transcribe_common import (
    find_subtitles,
    write_transcript,
    write_progress,
    resolve_video,
    ensure_ffmpeg,
    run,
)

# ---------------------------------------------------------------- 默认配置

DEFAULT_VAD_SEGMENT_MS = 10000  # VAD 最大分段时长（毫秒），越小段越细

# SenseVoice 原始输出含特殊 token 前缀（<|zh|><|NEUTRAL|><|Speech|><|woitn|>），需清洗
_LANG_TAG_RE = re.compile(r"<\|[^|]*\|>")

# ---------------------------------------------------------------- 可选模型

# FunASR AutoModel 支持的中文 ASR 模型
# key → (model_id, 需要 punc_model, 描述)
MODEL_CATALOG: dict[str, tuple[str, str | None, str]] = {
    "SenseVoiceSmall": (
        "iic/SenseVoiceSmall",
        None,              # 内置标点，无需额外 punc 模型
        "234M 参数，非自回归，极快，内置标点/情感/事件，CER ~2-3%",
    ),
    "paraformer-large": (
        "iic/speech_paraformer-large_asr_nat-zh-cn-16k-common-vocab8404-pytorch",
        "ct-punc",         # 需要额外标点模型
        "~220M 参数，CER 1.95%，精度最高，自回归较慢，GPU 推荐",
    ),
    "paraformer-zh": (
        "iic/speech_paraformer_asr_nat-zh-cn-16k-common-vocab8404-online",
        "ct-punc",
        "~68M 参数，轻量，CER 3.73%，CPU 友好（原离线版 ID 已下架，改用 online 版）",
    ),
}

DEFAULT_MODEL = "SenseVoiceSmall"

# VAD 模型（模型 ID → 本地目录候选名）
DEFAULT_VAD_MODEL = "iic/speech_fsmn_vad_zh-cn-16k-common-pytorch"

# 标点模型 ID → 本地目录候选名（paraformer 系列需要）
DEFAULT_PUNC_MODEL = "iic/punc_ct-transformer_zh-cn-common-vocab272727-pytorch"


# ---------------------------------------------------------------- 本地模型目录
#
# 允许用户手工指定模型根目录，直接从本地加载，避免联网下载。
# 未指定时完全走原有逻辑（FunASR 按 ModelScope ID 自动下载到默认缓存）。

def _resolve_env_model_dir(cli_value: str | None = None) -> str | None:
    """模型根目录取值优先级：命令行 --model-dir > STS_MODEL_DIR > FUNASR_MODEL_DIR
    > 默认探测脚本同级 models/ 目录（命中即用本地模型）。"""
    for raw in (
        cli_value,
        os.environ.get("STS_MODEL_DIR"),
        os.environ.get("FUNASR_MODEL_DIR"),
    ):
        if raw and str(raw).strip():
            return os.path.abspath(os.path.expanduser(str(raw).strip()))
    # 兜底：脚本同级 models/ 目录（与 config.py 默认探测一致）
    default_models = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models")
    if os.path.isdir(default_models):
        return os.path.abspath(default_models)
    return None


def _is_model_dir(path: str) -> bool:
    """判断目录是否像一个可用的 FunASR/ModelScope 模型本体目录。"""
    if not os.path.isdir(path):
        return False
    markers = (
        "config.yaml",      # ModelScope 模型配置（必需）
        "model.pt",         # FunASR 权重（常见）
        "model.pb",
        "model.onnx",
        "configuration.json",
    )
    for name in markers:
        if os.path.exists(os.path.join(path, name)):
            return True
    return False


def _model_dir_candidates(root: str, model_id: str, name: str, *, allow_root: bool = True) -> list[str]:
    """按多种常见布局生成候选目录（越靠前优先级越高）。

    支持 POSIX 风格根路径（如容器内 /models）：在 Windows 上如果 root 以 "/" 开头
    且非盘符（如 /models），全程用 posixpath 拼接/规范化，避免 os.path.join 产生
    "/models\\xxx" 混合分隔符或 normpath 把 "/models" 改成 "\\models"。
    """
    rel = model_id.replace("\\", "/").strip("/")
    # 相对路径去掉可能的 iic/ 前缀，得到短名
    short = rel.split("/")[-1] if "/" in rel else rel
    names = []
    for n in (name, short, rel):
        if n and n not in names:
            names.append(n)
    if model_id == DEFAULT_VAD_MODEL:
        names.append("fsmn-vad")
    elif model_id in ("ct-punc", DEFAULT_PUNC_MODEL):
        names.extend(["ct-punc", DEFAULT_PUNC_MODEL])

    use_posix = (os.name == "nt" and root.startswith("/") and not root.startswith("//"))
    if use_posix:
        import posixpath
        join, norm = posixpath.join, posixpath.normpath
    else:
        join, norm = os.path.join, os.path.normpath

    cands: list[str] = [root] if allow_root else []
    for n in names:
        cands.append(join(root, n))
    for n in names:
        cands.append(join(root, "hub", "models", n))
        cands.append(join(root, "models", n))
    # ModelScope 1.x：<root>/hub/models/iic/<short>
    if "/" in rel:
        cands.append(join(root, "hub", "models", rel))
        cands.append(join(root, "models", rel))
        cands.append(join(root, "hub", "models", *rel.split("/")))
        cands.append(join(root, "models", *rel.split("/")))
    else:
        # 简名模型（如 fsmn-vad / ct-punc）在 ModelScope 缓存中同样位于 iic/ 下
        cands.append(join(root, "iic", rel))
        cands.append(join(root, "hub", "models", "iic", rel))
        cands.append(join(root, "models", "iic", rel))
    # 去重保序
    seen, out = set(), []
    for c in cands:
        c = norm(c)
        if c not in seen:
            seen.add(c)
            out.append(c)
    return out


def _locate_local_model(root: str, model_id: str, name: str, *, allow_root: bool = True) -> str | None:
    """在模型根目录下定位模型本体，返回本地目录或 None。"""
    for cand in _model_dir_candidates(root, model_id, name, allow_root=allow_root):
        if _is_model_dir(cand):
            return cand
    return None


def _apply_model_cache_env(root: str | None) -> None:
    """把下载缓存指向用户目录，使回退下载时也落在指定位置。"""
    if not root:
        return
    try:
        os.makedirs(root, exist_ok=True)
    except OSError:
        return
    # FunASR / modelscope 都识别该变量
    os.environ.setdefault("MODELSCOPE_CACHE", root)
    os.environ.setdefault("HF_HOME", os.path.join(root, "huggingface"))


# ---------------------------------------------------------------- 设备检测

def detect_device() -> str:
    """自动检测最佳推理设备：CUDA GPU > Apple MPS > CPU。"""
    try:
        import torch
    except ImportError:
        return "cpu"

    # CUDA
    if torch.cuda.is_available():
        gpu_name = torch.cuda.get_device_name(0)
        print(f"  GPU 检测: {gpu_name} (CUDA {torch.version.cuda})")
        return "cuda:0"

    # Apple Silicon MPS
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        print("  GPU 检测: Apple MPS (Metal)")
        return "mps"

    # 华为 NPU（Ascend）
    try:
        if hasattr(torch, "npu") and torch.npu.is_available():
            print("  NPU 检测: Ascend NPU")
            return "npu:0"
    except (AttributeError, RuntimeError):
        pass

    print("  GPU 检测: 未检测到 GPU，使用 CPU 推理")
    return "cpu"


def select_model(device: str) -> str:
    """根据设备自动选择最佳模型（CPU 时优先轻量模型）。"""
    # GPU 可用 → SenseVoiceSmall（GPU 加速 + 高精度 + 内置标点）
    # CPU 仅 → SenseVoiceSmall（非自回归架构，CPU 也快）
    # 两者都选 SenseVoiceSmall，区别在 device
    return DEFAULT_MODEL


# ---------------------------------------------------------------- 文本清洗

def _clean_text(text: str, model_name: str) -> str:
    """去除模型输出的特殊 token 标签，返回纯文本。"""
    if model_name == "SenseVoiceSmall":
        # SenseVoice 输出含 <|zh|><|NEUTRAL|><|Speech|><|woitn|> 等前缀
        return _LANG_TAG_RE.sub("", text).strip()
    return text.strip()


# ---------------------------------------------------------------- FunASR AutoModel 转录

def transcribe_funasr(
    video: str,
    out_dir: str,
    model_name: str = DEFAULT_MODEL,
    device: str = "cpu",
    vad_segment_ms: int = DEFAULT_VAD_SEGMENT_MS,
    model_dir: str | None = None,
) -> list[dict] | None:
    """通过 FunASR AutoModel 转录音频，返回 segments 或 None。

    直接在进程内加载模型，无需启动独立服务。
    使用 sentence_timestamp=True 获取 VAD 分段的句级时间戳。

    model_dir 非空时，优先从该目录按本地布局定位模型本体/VAD/标点模型，
    命中即用本地路径加载（离线可用）；未命中则回退 ModelScope ID 下载，
    下载缓存同样落在 model_dir 下。
    """
    try:
        import torch  # noqa: F401  (funasr AutoModel 依赖 torch，缺失时报错更准确)
    except ImportError:
        print("  × 未安装 torch，无法使用 FunASR 模式（funasr 需要 PyTorch）")
        print("    安装: pip install torch torchaudio")
        return None

    try:
        from funasr import AutoModel
    except ImportError as e:
        print(f"  × funasr 导入失败: {e}")
        print("    安装: pip install -U funasr")
        return None

    if model_name not in MODEL_CATALOG:
        print(f"  × 未知模型: {model_name}，可选: {', '.join(MODEL_CATALOG)}")
        return None

    model_id, punc_model, model_desc = MODEL_CATALOG[model_name]
    t_start = time.perf_counter()

    # 0. 本地模型目录解析（用户指定时生效；未指定保持原逻辑）
    model_ref = model_id
    vad_ref = DEFAULT_VAD_MODEL
    punc_ref = punc_model
    if model_dir:
        _apply_model_cache_env(model_dir)
        if not os.path.isdir(model_dir):
            print(f"  ! 模型目录不存在: {model_dir}（将回退联网下载）")
        else:
            hit = _locate_local_model(model_dir, model_id, model_name)
            if hit:
                model_ref = hit
            vad_hit = _locate_local_model(model_dir, DEFAULT_VAD_MODEL, DEFAULT_VAD_MODEL, allow_root=False)
            if vad_hit:
                vad_ref = vad_hit
            punc_hit = None
            if punc_model:
                punc_hit = _locate_local_model(model_dir, punc_model, punc_model, allow_root=False)
                if punc_hit:
                    punc_ref = punc_hit
            print(f"  模型目录: {model_dir}")
            print(f"    ASR  : {model_ref}")
            print(f"    VAD  : {vad_ref}")
            if punc_model:
                print(f"    标点 : {punc_ref}")
            if not hit:
                print("    ! 未在该目录找到模型本体，将回退联网下载")

    offline = os.environ.get("STS_MODEL_AUTO_DOWNLOAD", "1").lower() in ("0", "false", "no")
    if offline and (model_ref == model_id or vad_ref == DEFAULT_VAD_MODEL or (punc_model and punc_ref == punc_model)):
        write_progress(out_dir, "model_load", "error", "离线模型不完整，请同时提供 ASR、VAD 及所需标点模型")
        print("  × 禁止自动下载：本地 ASR/VAD/标点模型不完整，请先运行 processors/check_models.py")
        return None

    # 1. 提取 16kHz 单声道 WAV
    write_progress(out_dir, "audio_extract", "processing", detail="提取音频中")
    wav = os.path.join(out_dir, "audio.wav")
    run(["ffmpeg", "-y", "-i", video, "-vn", "-ar", "16000", "-ac", "1", wav,
         "-hide_banner", "-loglevel", "error"])
    if not os.path.exists(wav):
        write_progress(out_dir, "audio_extract", "error", "无法提取音频轨道")
        print("  ! 无法提取音频轨道")
        return None
    write_progress(out_dir, "audio_extract", "done", time.perf_counter() - t_start,
                    "音频提取完成")

    try:
        # 2. 加载模型（未指定本地目录时自动从 ModelScope 下载到 ~/.cache/modelscope/）
        write_progress(out_dir, "model_load", "processing", "加载模型中")
        print(f"  FunASR 加载模型: {model_name} ({model_desc})")
        print(f"  设备: {device} | VAD 段长: {vad_segment_ms}ms")
        if punc_model:
            print(f"  标点模型: {punc_ref}")

        try:
            model_kwargs = dict(
                model=model_ref,
                vad_model=vad_ref,
                vad_kwargs={"max_single_segment_time": vad_segment_ms},
                device=device,
                disable_update=True,
            )
            if punc_model:
                model_kwargs["punc_model"] = punc_ref
            model = AutoModel(**model_kwargs)
        except Exception as e:
            write_progress(out_dir, "model_load", "error", f"模型加载失败: {e}")
            print(f"  × FunASR 模型加载失败: {e}")
            return None
        write_progress(out_dir, "model_load", "done", None, "模型加载完成")

        # 3. 转录（sentence_timestamp=True 获取句级时间戳）
        import soundfile as sf
        try:
            duration = float(sf.info(wav).duration)
        except Exception:
            duration = 0.0

        device_label = "GPU" if device.startswith(("cuda", "mps", "npu")) else "CPU"
        print(f"  FunASR 识别中（音频 {duration:.0f}s，{device_label}，请稍候）...")
        write_progress(out_dir, "transcribing", "processing", f"识别中 (音频 {duration:.0f}s)")

        result = model.generate(
            input=wav,
            sentence_timestamp=True,
            batch_size_s=300,
        )

        if not result:
            write_progress(out_dir, "transcribing", "error", "FunASR 返回空结果")
            print("  × FunASR 返回空结果")
            return None

        # 4. 解析 sentence_info 为 segments
        segs: list[dict] = []
        sentence_info = result[0].get("sentence_info", [])
        if sentence_info:
            for s in sentence_info:
                text = _clean_text(s.get("text", ""), model_name)
                if text:
                    segs.append({
                        "start": round(s.get("start", 0) / 1000, 2),
                        "end": round(s.get("end", 0) / 1000, 2),
                        "text": text,
                    })
        else:
            # 无 sentence_info：从纯文本构建（按 VAD 分段回退）
            raw_text = _clean_text(result[0].get("text", ""), model_name)
            if raw_text:
                segs = [{"start": 0.0, "end": round(duration, 2), "text": raw_text}]

        dt = time.perf_counter() - t_start
        chars = sum(len(s["text"]) for s in segs)
        rtf = dt / max(duration, 1)
        print(f"  识别完成: {len(segs)} 段 / {chars} 字 / 耗时 {dt:.0f}s（RTF {rtf:.3f}）")
        write_progress(out_dir, "done", "done", dt,
                        f"识别完成: {len(segs)} 段 / {chars} 字")

        return segs or None

    except Exception as e:
        write_progress(out_dir, "transcribing", "error", f"转录异常: {e}")
        raise

    finally:
        try:
            os.remove(wav)
        except OSError:
            pass


# ---------------------------------------------------------------- 主流程

def main() -> int:
    ap = argparse.ArgumentParser(
        description="parsing_video 转录（字幕优先 / FunASR ASR）"
    )
    ap.add_argument("source", help="视频 URL 或本地路径（与传给 crv 的一致）")
    ap.add_argument("out_dir", help="crv 输出目录")
    ap.add_argument("--vad-segment-ms", type=int, default=DEFAULT_VAD_SEGMENT_MS,
                    help=f"VAD 最大分段时长毫秒（默认 {DEFAULT_VAD_SEGMENT_MS}，越小段越细）")
    ap.add_argument("--model", default=None,
                    help=f"FunASR 模型名称（默认自动选择，可选: {', '.join(MODEL_CATALOG)}）")
    ap.add_argument("--device", default=None,
                    help="推理设备（默认自动检测，如 cpu / cuda:0 / mps）")
    ap.add_argument("--no-subtitles", action="store_true",
                    help="跳过字幕查找，直接 ASR（音频文件适用，绕过字幕优先）")
    ap.add_argument("--model-dir", default=None,
                    help="本地模型根目录（也可用环境变量 STS_MODEL_DIR / "
                         "FUNASR_MODEL_DIR）。指定后优先从该目录读取模型文件，"
                         "找不到才回退联网下载；不指定则保持原有下载逻辑")
    args = ap.parse_args()

    if not os.path.isdir(args.out_dir):
        raise SystemExit(f"× 输出目录不存在: {args.out_dir}（请先运行 crv）")

    video = resolve_video(args.source, args.out_dir)
    if not video or not os.path.exists(video):
        raise SystemExit(f"× 找不到视频文件: {args.source}")

    ensure_ffmpeg()

    # 设备检测 & 模型选择
    device = args.device or detect_device()
    model_name = args.model or select_model(device)

    # 本地模型目录（命令行 > 环境变量；为空则走原有下载逻辑）
    model_dir = _resolve_env_model_dir(args.model_dir)
    if model_dir:
        print(f"  本地模型目录: {model_dir}")

    if model_name not in MODEL_CATALOG:
        raise SystemExit(f"× 未知模型: {model_name}，可选: {', '.join(MODEL_CATALOG)}")

    # 字幕优先（--no-subtitles 时跳过，音频文件直接 ASR）
    segs = None
    if not args.no_subtitles:
        segs = find_subtitles(args.source, video, args.out_dir)
    if segs is not None:
        note = "transcript.txt (from the video's own subtitles)"
    else:
        if args.no_subtitles:
            print("  音频模式：跳过字幕，直接使用 FunASR 识别")
        else:
            print(f"  视频无字幕，使用 FunASR ({model_name}) 识别音频")
        segs = transcribe_funasr(video, args.out_dir,
                                 model_name=model_name,
                                 device=device,
                                 vad_segment_ms=args.vad_segment_ms,
                                 model_dir=model_dir)

        if segs is not None:
            note = f"transcript.txt (transcribed by FunASR {model_name}, device={device})"
        else:
            raise SystemExit(
                "× FunASR 转录失败（无字幕且 ASR 未产出结果）。\n"
                "  请检查：\n"
                "    1. funasr 是否已安装（pip install -U funasr）\n"
                "    2. 模型是否可用（未指定 --model-dir 时首次运行自动下载，"
                "需网络可达 ModelScope；指定目录时确认目录内模型文件完整）\n"
                "    3. 音频轨道是否正常（ffmpeg 提取 wav 是否成功）"
            )

    write_transcript(args.out_dir, segs or [], note)
    print(f"  转录完成: {note}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
