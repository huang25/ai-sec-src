#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""在线语音转录脚本（OpenAI 兼容接口）。

通过 OpenAI 兼容的 /v1/audio/transcriptions 接口调用在线 ASR 服务，
支持任何兼容此协议的服务（如 OpenAI Whisper API、Groq Whisper、
本地 whisper.cpp server、Azure OpenAI 等）。

流程（字幕优先，在线 ASR）：
  1. 附加字幕：本地视频同目录下的 <name>.srt / <name>.vtt
  2. 内嵌字幕：ffmpeg 提取第一条字幕轨道
  3. 无字幕时：ffmpeg 提取 16kHz 单声道 wav → 上传在线服务 → SRT 解析

环境变量配置：
  PV_ASR_API_URL       在线 ASR API 地址（必填，如 https://api.openai.com/v1/audio/transcriptions）
  PV_ASR_API_KEY       API 密钥（必填）
  PV_ASR_MODEL         模型名称（如 whisper-1、large-v3 等）
  PV_ASR_LANGUAGE      语言提示（如 zh，默认不指定让模型自动检测）
  PV_ASR_TIMEOUT       单次请求超时秒数（默认 300）
  PV_ASR_RESPONSE_FORMAT  响应格式（timestamp_json / srt / verbose_json / text，默认 timestamp_json）

输出：
  - transcript.txt  （纯文本，一段一行）
  - transcript.json ({"segments": [{"start": s, "end": s, "text": str}]})
  - transcript_progress.json（实时进度）
  - 更新 MANIFEST.txt

用法：
  python transcribe_remote.py <video> <out_dir>

环境变量示例：
  set PV_ASR_API_URL=https://api.openai.com/v1/audio/transcriptions
  set PV_ASR_API_KEY=sk-xxxx
  set PV_ASR_MODEL=whisper-1
  python transcribe_remote.py "video.mp4" output/demo
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

# Windows 下 stdout/stderr 编码降级
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass

# ---------------------------------------------------------------- 复用共享函数
from transcribe_common import (
    find_subtitles,
    write_transcript,
    write_progress,
    resolve_video,
    ensure_ffmpeg,
    parse_cues,
    run,
)

# ---------------------------------------------------------------- 默认配置

DEFAULT_TIMEOUT = int(os.environ.get("PV_ASR_TIMEOUT", "300"))
DEFAULT_RESPONSE_FORMAT = os.environ.get("PV_ASR_RESPONSE_FORMAT", "timestamp_json")


# ---------------------------------------------------------------- 词级时间戳解析

def _parse_timestamp_json(data: dict) -> list[dict]:
    """解析 {"text": "词1 词2 词3", "timestamp": [[s1,e1], [s2,e2], ...]} 格式。

    这种格式由某些 OpenAI 兼容服务返回（如 whisper.cpp 的 timestamp_json）：
    - text 是空格分隔的词序列
    - timestamp 是每个词的 [start_ms, end_ms]

    将连续的词按 5 秒间隔分组合并成句子段，避免每词一段过于碎片化。
    """
    text_raw = data.get("text", "").strip()
    timestamps = data.get("timestamp", [])

    if not text_raw or not timestamps:
        return []

    # 按空格拆分词
    words = text_raw.split()
    if len(words) != len(timestamps):
        # 数量不匹配，退回整段一条
        return [{"start": 0.0, "end": round(timestamps[-1][1] / 1000, 2) if timestamps else 0,
                 "text": text_raw}]

    # 按自然停顿间隔分组合并词为句子（默认 800ms）
    GROUP_GAP_MS = int(os.environ.get("PV_ASR_SENTENCE_GAP_MS", "800"))
    segs: list[dict] = []
    cur_words: list[str] = []
    cur_start_ms = timestamps[0][0]
    cur_end_ms = timestamps[0][1]

    for word, (start_ms, end_ms) in zip(words, timestamps):
        if cur_words and (start_ms - cur_end_ms > GROUP_GAP_MS):
            # 间隔超过阈值，提交当前段
            segs.append({
                "start": round(cur_start_ms / 1000, 2),
                "end": round(cur_end_ms / 1000, 2),
                "text": "".join(cur_words),  # 中文不需空格
            })
            cur_words = []
            cur_start_ms = start_ms

        cur_words.append(word)
        cur_end_ms = end_ms

    # 提交最后一段
    if cur_words:
        segs.append({
            "start": round(cur_start_ms / 1000, 2),
            "end": round(cur_end_ms / 1000, 2),
            "text": "".join(cur_words),
        })

    return segs


# ---------------------------------------------------------------- 在线 ASR 转录

def transcribe_remote(
    video: str,
    out_dir: str,
    api_url: str,
    api_key: str,
    model: str = "",
    language: str = "",
    timeout: int = DEFAULT_TIMEOUT,
    response_format: str = DEFAULT_RESPONSE_FORMAT,
) -> list[dict] | None:
    """通过 OpenAI 兼容接口转录音频，返回 segments 或 None。"""
    import requests

    t_start = time.perf_counter()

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
        # 2. 上传到在线 ASR 服务
        import soundfile as sf
        try:
            duration = float(sf.info(wav).duration)
        except Exception:
            duration = 0.0

        write_progress(out_dir, "model_load", "processing", "连接在线 ASR 服务")
        print(f"  在线 ASR: {api_url}")
        print(f"  模型: {model or '(默认)'} | 响应格式: {response_format} | 超时: {timeout}s")
        print(f"  音频时长: {duration:.0f}s")

        headers = {"Authorization": f"Bearer {api_key}"}
        data = {"model": model} if model else {}
        if language:
            data["language"] = language
        data["response_format"] = response_format

        write_progress(out_dir, "transcribing", "processing",
                        f"上传识别中 (音频 {duration:.0f}s)")
        print(f"  上传识别中（音频 {duration:.0f}s，请稍候）...")

        with open(wav, "rb") as audio_file:
            files = {"file": (os.path.basename(wav), audio_file, "audio/wav")}
            try:
                resp = requests.post(
                    api_url, headers=headers, data=data, files=files,
                    timeout=timeout,
                )
            except requests.exceptions.Timeout:
                write_progress(out_dir, "transcribing", "error",
                                f"请求超时 ({timeout}s)")
                print(f"  × 在线 ASR 请求超时 ({timeout}s)")
                return None
            except requests.exceptions.ConnectionError as e:
                write_progress(out_dir, "transcribing", "error",
                                f"连接失败: {e}")
                print(f"  × 连接失败: {e}")
                return None

        if resp.status_code != 200:
            err_msg = f"HTTP {resp.status_code}: {resp.text[:300]}"
            write_progress(out_dir, "transcribing", "error", err_msg)
            print(f"  × 在线 ASR 返回错误: {err_msg}")
            return None

        write_progress(out_dir, "model_load", "done", None, "在线服务响应")

        # 3. 解析响应
        segs: list[dict] = []

        if response_format == "srt" or response_format == "vtt":
            # SRT/VTT 格式：直接用 parse_cues 解析时间戳
            raw = resp.text
            segs = parse_cues(raw)
            if segs:
                print(f"  从 {response_format} 解析得到 {len(segs)} 段")
        elif response_format == "verbose_json":
            # verbose_json：包含 segments 数组，每段有 start/end/text
            try:
                data = resp.json()
                for s in data.get("segments", []):
                    text = s.get("text", "").strip()
                    if text:
                        segs.append({
                            "start": round(float(s.get("start", 0)), 2),
                            "end": round(float(s.get("end", 0)), 2),
                            "text": text,
                        })
            except (json.JSONDecodeError, KeyError) as e:
                print(f"  × 解析 verbose_json 失败: {e}")
        elif response_format == "timestamp_json":
            # {"text": "词1 词2", "timestamp": [[s,e], ...], "segments": [...]} 格式
            # 优先使用服务端返回的 segments（句子级分段）
            # 无 segments 时回退到本地按停顿间隔分组合并词级时间戳
            try:
                data = resp.json()
                if data.get("segments"):
                    for s in data["segments"]:
                        text = s.get("text", "").strip()
                        if text:
                            segs.append({
                                "start": round(float(s.get("start", 0)), 2),
                                "end": round(float(s.get("end", 0)), 2),
                                "text": text,
                            })
                    if segs:
                        print(f"  从服务端 segments 解析得到 {len(segs)} 段")
                if not segs:
                    segs = _parse_timestamp_json(data)
                    if segs:
                        print(f"  从 timestamp_json 本地合并得到 {len(segs)} 段")
            except (json.JSONDecodeError, KeyError) as e:
                print(f"  × 解析 timestamp_json 失败: {e}")
        elif response_format == "text":
            # 纯文本：无时间戳，整段一条
            raw_text = resp.text.strip()
            if raw_text:
                segs = [{"start": 0.0, "end": round(duration, 2), "text": raw_text}]
        else:
            # 尝试 JSON 格式自动检测
            try:
                data = resp.json()
                # 优先检测服务端 segments（句子级分段）
                if data.get("segments"):
                    for s in data["segments"]:
                        text = s.get("text", "").strip()
                        if text:
                            segs.append({
                                "start": round(float(s.get("start", 0)), 2),
                                "end": round(float(s.get("end", 0)), 2),
                                "text": text,
                            })
                    if segs:
                        print(f"  自动识别 segments，解析得到 {len(segs)} 段")
                # 其次检测词级时间戳格式 {"text": "...", "timestamp": [[s,e],...]}
                elif "timestamp" in data and "text" in data:
                    segs = _parse_timestamp_json(data)
                    if segs:
                        print(f"  自动识别 timestamp_json 格式，解析得到 {len(segs)} 段")
                else:
                    raw_text = data.get("text", "").strip()
                    if raw_text:
                        segs = [{"start": 0.0, "end": round(duration, 2), "text": raw_text}]
            except json.JSONDecodeError:
                # 退回当纯文本处理
                raw_text = resp.text.strip()
                if raw_text:
                    segs = [{"start": 0.0, "end": round(duration, 2), "text": raw_text}]

        if not segs:
            write_progress(out_dir, "transcribing", "error", "解析结果为空")
            print("  × 在线 ASR 返回空结果")
            return None

        dt = time.perf_counter() - t_start
        chars = sum(len(s["text"]) for s in segs)
        rtf = dt / max(duration, 1)
        print(f"  识别完成: {len(segs)} 段 / {chars} 字 / 耗时 {dt:.0f}s（RTF {rtf:.3f}）")
        write_progress(out_dir, "done", "done", dt,
                        f"识别完成: {len(segs)} 段 / {chars} 字")

        return segs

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
        description="parsing_video 转录（字幕优先 / 在线 ASR — OpenAI 兼容接口）"
    )
    ap.add_argument("source", help="视频 URL 或本地路径（与传给 crv 的一致）")
    ap.add_argument("out_dir", help="crv 输出目录")
    ap.add_argument("--no-subtitles", action="store_true",
                    help="跳过字幕查找，直接 ASR（音频文件适用，绕过字幕优先）")
    args = ap.parse_args()

    if not os.path.isdir(args.out_dir):
        raise SystemExit(f"× 输出目录不存在: {args.out_dir}（请先运行 crv）")

    video = resolve_video(args.source, args.out_dir)
    if not video or not os.path.exists(video):
        raise SystemExit(f"× 找不到视频文件: {args.source}")

    ensure_ffmpeg()

    # 读取在线 ASR 配置
    api_url = os.environ.get("PV_ASR_API_URL", "")
    api_key = os.environ.get("PV_ASR_API_KEY", "")
    model = os.environ.get("PV_ASR_MODEL", "")
    language = os.environ.get("PV_ASR_LANGUAGE", "")

    if not api_url or not api_key:
        raise SystemExit(
            "× 未配置在线 ASR 服务，请设置环境变量：\n"
            "    PV_ASR_API_URL   — API 地址（如 https://api.openai.com/v1/audio/transcriptions）\n"
            "    PV_ASR_API_KEY   — API 密钥\n"
            "  可选：PV_ASR_MODEL / PV_ASR_LANGUAGE / PV_ASR_TIMEOUT / PV_ASR_RESPONSE_FORMAT"
        )

    # 字幕优先（--no-subtitles 时跳过，音频文件直接 ASR）
    segs = None
    if not args.no_subtitles:
        segs = find_subtitles(args.source, video, args.out_dir)
    if segs is not None:
        note = "transcript.txt (from the video's own subtitles)"
    else:
        engine = f"在线 ASR ({model or 'default'})"
        if args.no_subtitles:
            print(f"  音频模式：跳过字幕，直接使用 {engine} 识别")
        else:
            print(f"  视频无字幕，使用 {engine} 识别音频")
        segs = transcribe_remote(video, args.out_dir,
                                  api_url=api_url, api_key=api_key,
                                  model=model, language=language,
                                  timeout=DEFAULT_TIMEOUT,
                                  response_format=DEFAULT_RESPONSE_FORMAT)
        if segs is not None:
            note = f"transcript.txt (transcribed by {engine})"
        else:
            raise SystemExit(
                "× 在线 ASR 转录失败（无字幕且 ASR 未产出结果）。\n"
                "  请检查：\n"
                "    1. PV_ASR_API_URL / PV_ASR_API_KEY 是否正确\n"
                "    2. 网络是否可达\n"
                "    3. 音频轨道是否正常（ffmpeg 提取 wav 是否成功）"
            )

    write_transcript(args.out_dir, segs or [], note)
    print(f"  转录完成: {note}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
