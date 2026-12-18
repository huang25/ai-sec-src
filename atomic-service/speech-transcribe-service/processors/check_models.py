"""部署前检查离线模型；--load 额外加载模型，验证权重与运行依赖。"""
import argparse
import os
from pathlib import Path

from transcribe_funasr import (
    DEFAULT_MODEL, DEFAULT_VAD_MODEL, MODEL_CATALOG, _locate_local_model,
)


def model_paths(root: str, name: str) -> dict[str, str]:
    if name not in MODEL_CATALOG:
        raise ValueError(f"未知模型：{name}")
    model_id, punc, _ = MODEL_CATALOG[name]
    refs = {"model": _locate_local_model(root, model_id, name),
            "vad_model": _locate_local_model(root, DEFAULT_VAD_MODEL, DEFAULT_VAD_MODEL, allow_root=False)}
    if punc:
        refs["punc_model"] = _locate_local_model(root, punc, punc, allow_root=False)
    for label, value in refs.items():
        if not value:
            raise ValueError(f"缺少 {label}：请上传完整模型目录到 {root}")
        folder = Path(value)
        if not any((folder / f).is_file() for f in ("config.yaml", "configuration.json")):
            raise ValueError(f"缺少模型配置：{value}")
        if not any((folder / f).is_file() and (folder / f).stat().st_size > 0
                   for f in ("model.pt", "model.pb", "model.onnx")):
            raise ValueError(f"缺少模型权重或权重为空：{value}")
    return refs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--load", action="store_true")
    args = parser.parse_args()
    if os.environ.get("STS_TRANSCRIBE_ENGINE", "funasr") == "remote":
        if not os.environ.get("PV_ASR_API_URL") or not os.environ.get("PV_ASR_API_KEY"):
            raise SystemExit("remote 引擎必须配置 PV_ASR_API_URL 和 PV_ASR_API_KEY")
        print("PASS: remote 引擎配置齐全；仍需实际音频验收")
        return
    try:
        refs = model_paths(os.environ.get("STS_MODEL_DIR", "/models"), os.environ.get("STS_MODEL_NAME") or DEFAULT_MODEL)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    for label, value in refs.items():
        print(f"{label}: {value}")
    if args.load:
        # 明确使用本地路径，不允许部署检查静默下载。
        os.environ.update(MODELSCOPE_OFFLINE="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
        from funasr import AutoModel
        AutoModel(**refs, device="cpu", disable_update=True)
        print("PASS: CPU 离线模型加载成功；仍需实际音频验收")
    else:
        print("PASS: 本地 ASR/VAD/标点模型文件检查通过（未加载模型）")


if __name__ == "__main__":
    main()
