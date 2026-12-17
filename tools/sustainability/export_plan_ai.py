# SPDX-License-Identifier: MPL-2.0
"""Export the verified visual backbone to ONNX for DirectML GPU inference."""
import argparse
import hashlib
import json
from pathlib import Path

from plan_ai import REVISION, _directory, _load


def export(directory: Path):
    import onnx
    import torch
    _, model, metadata = _load(str(directory))
    size = int(metadata["input_size"])
    output = directory / "backbone.onnx"
    # Match the upstream opset and fixed training tile size. The graph has a
    # batch of one, bounding GPU allocation and preserving 1920px detections.
    with torch.inference_mode():
        torch.onnx.export(model.model.backbone, torch.zeros(1, 3, size, size),
                          str(output), input_names=["images"],
                          output_names=["features_8", "features_16", "features_32"], opset_version=16,
                          dynamo=False, do_constant_folding=True)
    onnx.checker.check_model(str(output))
    with output.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    (directory / "backbone.onnx.json").write_text(json.dumps({"revision": REVISION, "sha256": digest,
        "inputSize": size, "opset": 16, "torchVersion": torch.__version__}, indent=2), encoding="utf-8")
    print(f"Exported and checked {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path)
    args = parser.parse_args()
    export(_directory(args.model_dir))
