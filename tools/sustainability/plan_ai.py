# SPDX-License-Identifier: MPL-2.0
"""Opt-in local D-FINE wall proposals. Import and inference never fetch assets.

Run inside the dedicated analysis subprocess. Inputs and outputs use image pixel
coordinates, with metric thickness derived from the calibrated sheet scale.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import math
import os
import sys
from contextlib import redirect_stdout
from functools import lru_cache
from pathlib import Path

MODEL_ID = "digitalpresso/floorplan-dfine-str"
REVISION = "e117e4def0a57afdb0dfd866935a332699a684c5"
DFINE_REVISION = "956d1709314c2c6a4df6f34de232054578a7449f"
MODEL_INFO = {"id": MODEL_ID, "revision": REVISION, "license": "Apache-2.0",
              "kind": "wall-object-detection"}
ASSET_HASHES = {
    "model.safetensors": "b61f9ceac81c81585599046ba73aa2164a4a2bae599c12c05c8c6907570774e5",
    "config.yml": "581e0ed9ca060952ab94fe321f328933b0de7f0af576505b438ebf555a784de3",
    "config.json": "419c14f6b57bcfecbd109442cdf64f2c7f6227332f360963c06d0e597f9b89a1",
    "inference/infer.py": "213425151e717b0f505fa7fc796d934fca4671c0bfee30359eb4f0b83c3a1a67",
}
MAX_EDGE = 3072
MAX_WALLS = 200
DEPENDENCIES = ("torch", "torchvision", "PIL", "yaml", "safetensors", "scipy",
                "tensorboard", "faster_coco_eval", "calflops", "transformers")


def _directory(model_dir=None) -> Path:
    default = Path(__file__).resolve().parents[2] / ".local-plan-ai"
    return Path(model_dir or os.environ.get("IFC_LITE_PLAN_AI_DIR") or default).resolve()


def availability(model_dir=None) -> dict:
    """Cheap local status check without importing torch or accessing the network."""
    directory = _directory(model_dir)
    missing = [name for name in ASSET_HASHES if not (directory / name).is_file()]
    if not (directory / f"D-FINE-{DFINE_REVISION}" / "src" / "core" / "yaml_config.py").is_file():
        missing.append(f"D-FINE-{DFINE_REVISION}/src")
    dependencies = [name for name in DEPENDENCIES if importlib.util.find_spec(name) is None]
    ready = not missing and not dependencies
    return {"available": ready, "model": MODEL_INFO.copy(), "missingAssets": missing,
            "missingDependencies": dependencies,
            "reason": "" if ready else "Run tools/sustainability/setup-plan-ai.ps1 to install the local model."}


def _validate(rgba, width, height, metres_per_pixel, min_length, min_thickness, max_thickness):
    if isinstance(width, bool) or isinstance(height, bool) or not isinstance(width, int) or not isinstance(height, int):
        raise ValueError("Image dimensions must be integers.")
    if not 1 <= width <= MAX_EDGE or not 1 <= height <= MAX_EDGE:
        raise ValueError(f"Image dimensions must be between 1 and {MAX_EDGE} pixels.")
    if not isinstance(rgba, (bytes, bytearray, memoryview)) or len(rgba) != width * height * 4:
        raise ValueError("RGBA length does not match image dimensions.")
    for name, value in (("metres_per_pixel", metres_per_pixel), ("min_length", min_length),
                        ("min_thickness", min_thickness), ("max_thickness", max_thickness)):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
            raise ValueError(f"{name} must be finite and positive.")
    if max_thickness < min_thickness:
        raise ValueError("max_thickness must be at least min_thickness.")


@lru_cache(maxsize=2)
def _load(directory: str, device: str = "cpu"):
    root = Path(directory)
    status = availability(root)
    if not status["available"]:
        raise RuntimeError(status["reason"])
    for name, expected in ASSET_HASHES.items():
        with (root / name).open("rb") as asset:
            actual = hashlib.file_digest(asset, "sha256").hexdigest()
        if actual != expected:
            raise RuntimeError(f"Local model asset failed integrity verification: {name}")
    # The pinned config has pretrained=false and no includes. Only safetensors
    # are loaded. No torch.hub, Hugging Face client or remote-code API is used.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import torch
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    spec = importlib.util.spec_from_file_location("ifc_lite_local_dfine", root / "inference" / "infer.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("Cannot load the installed local inference module.")
    inference = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(inference)
    with redirect_stdout(sys.stderr):
        model = inference.load_model(root / f"D-FINE-{DFINE_REVISION}", root, device)
    metadata = json.loads((root / "config.json").read_text(encoding="utf-8"))
    return inference, model, metadata


def proposals_from_detections(detections, width, height, metres_per_pixel,
                              min_length, min_thickness, max_thickness) -> tuple[list[dict], bool]:
    """Convert orthogonal wall boxes, rejecting unsafe or implausible geometry.

    Boxes are approximate wall envelopes, not segmentation masks. Their narrow
    side estimates thickness and requires the same visual review as raster runs.
    """
    candidates = []
    for detection in detections:
        if detection.get("category_id") != 1:
            continue
        box, score = detection.get("bbox"), detection.get("score")
        if not isinstance(box, (list, tuple)) or len(box) != 4:
            continue
        if any(not isinstance(value, (int, float)) or not math.isfinite(value) for value in [*box, score]):
            continue
        if not 0.3 <= score <= 1 or box[2] <= 0 or box[3] <= 0:
            continue
        x1, y1 = max(0, box[0]), max(0, box[1])
        x2, y2 = min(width, box[0] + box[2]), min(height, box[1] + box[3])
        w, h = x2 - x1, y2 - y1
        length, thickness = max(w, h), min(w, h)
        if thickness <= 0 or length < 3 * thickness or length * metres_per_pixel < min_length:
            continue
        if not min_thickness <= thickness * metres_per_pixel <= max_thickness:
            continue
        horizontal = w >= h
        candidate = {"a": [x1, (y1 + y2) / 2] if horizontal else [(x1 + x2) / 2, y1],
                     "b": [x2, (y1 + y2) / 2] if horizontal else [(x1 + x2) / 2, y2],
                     "thickness": thickness * metres_per_pixel, "score": score}
        candidates.append((candidate, horizontal))
    candidates.sort(key=lambda entry: (-entry[0]["score"], entry[0]["a"][1], entry[0]["a"][0]))
    kept = []
    for wall, horizontal in candidates:
        axis = 0 if horizontal else 1
        cross = 1 - axis
        duplicate = False
        for other, other_horizontal in kept:
            if other_horizontal != horizontal:
                continue
            thickness = min(wall["thickness"], other["thickness"]) / metres_per_pixel
            common = min(wall["b"][axis], other["b"][axis]) - max(wall["a"][axis], other["a"][axis])
            shorter = min(wall["b"][axis] - wall["a"][axis], other["b"][axis] - other["a"][axis])
            if abs(wall["a"][cross] - other["a"][cross]) <= thickness * 0.4 and common >= shorter * 0.8:
                duplicate = True
                break
        if duplicate:
            continue
        if len(kept) == MAX_WALLS:
            return [entry[0] for entry in kept], True
        kept.append((wall, horizontal))
    return [entry[0] for entry in kept], False


def inference_size(width: int, height: int, metres_per_pixel: float) -> tuple[int, int]:
    """Fit coarse sheets to the published D-FINE scale, within the tile budget.

    The model card recommends 60–70 px doors. Use an approximate 85 cm door as
    a scale reference, never a constraint on the geometry of the actual plan.
    """
    factor = min(MAX_EDGE / max(width, height), 4.0, max(1.0, 65 * metres_per_pixel / 0.85))
    return round(width * factor), round(height * factor)


def page_detections(detections, original: tuple[int, int], prepared: tuple[int, int]):
    """Undo each rounded image dimension separately before metric filtering."""
    sx, sy = original[0] / prepared[0], original[1] / prepared[1]
    for detection in detections:
        x, y, w, h = detection["bbox"]
        yield {**detection, "bbox": [x * sx, y * sy, w * sx, h * sy]}


def analyse_rgba(rgba: bytes, width: int, height: int, metres_per_pixel: float, *,
                 min_length=0.8, min_thickness=0.06, max_thickness=0.6, model_dir=None, device="auto") -> dict:
    """Infer locally from the placed sheet. The caller cancels its subprocess.

    At 3072px there are at most four 1920px tiles. One batch runs at a time.
    This function writes no source drawing, uploads nothing and never downloads.
    """
    _validate(rgba, width, height, metres_per_pixel, min_length, min_thickness, max_thickness)
    if device not in ("auto", "cpu", "gpu"):
        raise ValueError("device must be auto, cpu or gpu.")
    status = availability(model_dir)
    if not status["available"]:
        raise RuntimeError(status["reason"])
    from plan_ai_runtime import infer_local
    from PIL import Image
    image = Image.frombytes("RGBA", (width, height), bytes(rgba))
    # Transparent drawings must have the same white background as the viewer.
    background = Image.new("RGBA", image.size, (255, 255, 255, 255))
    image = Image.alpha_composite(background, image).convert("RGB")
    size = inference_size(width, height, metres_per_pixel)
    if size != image.size:
        image = image.resize(size, Image.Resampling.BICUBIC)
    detections, runtime, warnings = infer_local(image, _directory(model_dir), device, REVISION, _load)
    runtime["inferenceSize"] = list(size)
    if size != (width, height):
        warnings.append(f"Calibrated scan enlarged from {width} × {height} to {size[0]} × {size[1]} pixels for recognition.")
    boxes = page_detections(detections, (width, height), size)
    walls, truncated = proposals_from_detections(boxes, width, height, metres_per_pixel,
                                                min_length, min_thickness, max_thickness)
    return {"walls": walls, "truncated": truncated, "model": MODEL_INFO.copy(), "runtime": runtime,
            "warnings": [*warnings, "AI predicts wall boxes, not semantic masks. Check axes, widths and openings before creating IFC walls.",
                         "Diagonal and curved walls are unsupported. Different drawing styles can cause missed or spurious walls."]}
