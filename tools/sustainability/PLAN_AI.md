# Local wall detection

The optional AI mode reads the RGBA pixels of an already placed and calibrated sheet. It creates reviewable horizontal and vertical wall proposals. It uploads no drawing and never downloads anything during analysis. Installation is a separate, explicit network operation. The browser heuristic remains usable without Python or model files.

The model is [Digitalpresso D-FINE STR](https://huggingface.co/digitalpresso/floorplan-dfine-str), pinned to revision `e117e4def0a57afdb0dfd866935a332699a684c5`. It detects wall boxes. It supplies neither semantic wall masks nor OCR text. We derive an axis and approximate thickness from each plausible elongated box. Diagonal walls, curved walls, unusual hatching, poor scans and openings need manual review. The [published inference implementation](https://github.com/Digitalpresso-ai/floorplan-global/blob/main/floorplan_global/inference/infer.py) uses 1920px tiles with 25% overlap. Model weights are approximately 80 MB.

The publisher licenses weights and inference code under [Apache-2.0](https://huggingface.co/digitalpresso/floorplan-dfine-str/blob/main/LICENSE). Installation preserves the publisher's `LICENSE`, `NOTICE` and model card. Upstream [D-FINE](https://github.com/Peterande/D-FINE) is also Apache-2.0 and is pinned to commit `956d1709314c2c6a4df6f34de232054578a7449f`. Training data retains its own terms, as described in the model card. We do not redistribute training data. CubiCasa5K and MitUNet were considered, but their published weights carry noncommercial restrictions.

## Reading a low-resolution drawing

Calibrate a long known distance first. This controls the width filter and the image scale used inside the model. Re-run recognition explicitly after changing the calibration or detector options. Resuming a saved draft keeps its previous geometry.

The browser compares adjacent grayscale profiles between parallel faces to find repeated diagonal hatching even when the pale infill falls below the ink threshold. It can follow a continuous face past a short interruption in the opposite face, suppress a thin edge inside a wider core and reject repeated stair treads. When both faces break, matching hatching alone does not close the gap.

Local AI prepares coarse images according to the [model card’s scale recommendation](https://huggingface.co/digitalpresso/floorplan-dfine-str#limitations) of approximately 60–70 pixels across a door. An 85 cm reference width targets 65 pixels. Enlargement stops at 4× or 3072 pixels on the longer side, whichever comes first. The model's boxes are mapped back separately along X and Y before filtering dimensions. The server reports the prepared image dimensions in `runtime.inferenceSize`. Enlargement helps the detector recognize the drawing style. It cannot restore missing construction details.

In the viewer a measured run wins over an equivalent box. A wider, confident box may replace narrow overlapping finish marks or recover one incomplete run at a matching width. Check adjoining openings, glazing, cabinetry and stairs. A window drawn between continuous exterior faces can be proposed as part of a solid wall. The width is an estimate based on raster spacing, even when the editor displays it to the centimetre.

### Other detectors considered

* [xmarva/floorplan-detection](https://github.com/xmarva/floorplan-detection) provides MMDetection models and a FastAPI service. Its API returns box corners for walls and rooms. The project documents weaker results on small walls and a limit of 100 boxes per image.
* [FloorCAD YOLOv8n-seg](https://huggingface.co/mudasir13cs/floorcad-yolov8n-seg) predicts masks for a broad CAD symbol vocabulary. Its reported overall mask mAP50 is 0.187 on the publisher’s validation data.
* [GreenMap YOLO11x-OBB](https://huggingface.co/GreenMap/yolo11x-blueprint-wall-detector) supports rotated boxes. Its wall definition explicitly includes individual layers for quantity takeoff, so using these predictions would still require resolving overlapping finish layers.

These are model-card comparisons. The datasets and evaluation criteria differ. The local integration uses D-FINE and the same calibrated raster measurements on CPU and GPU.

## Installation on Windows

Run the following command from the repository root with [uv](https://docs.astral.sh/uv/getting-started/installation/) available. The script also recognizes `node_modules/.local-uv/uv.exe` when that local bootstrap is installed.

```powershell
powershell -ExecutionPolicy Bypass -File tools/sustainability/setup-plan-ai.ps1
```

The script creates `.venv-plan-ai`, installs Python 3.12 and pinned dependencies, downloads verified safetensors and inference assets to `.local-plan-ai`, and exports the visual backbone to ONNX locally. These directories are ignored by Git. It installs no system drivers. Use `-CpuOnly` to omit ONNX Runtime DirectML and its export. Use `-Uv C:/path/to/uv.exe` to choose another uv executable.

The explicit asset download can also be run separately.

```powershell
& .venv-plan-ai/Scripts/python.exe tools/sustainability/setup_plan_ai.py --download
& .venv-plan-ai/Scripts/python.exe tools/sustainability/export_plan_ai.py
```

The first command downloads public files. The second runs entirely locally. Omitting `--download` from the asset installer makes it exit before any network request. `IFC_LITE_PLAN_AI_DIR` can override the default model directory. Model and configuration hashes are checked before loading. The code loads safetensors and disables pretrained backbone downloads.

## Devices and limits

`analyse_rgba(..., device="auto")` prefers an available CUDA PyTorch runtime, then a local DirectML export, then CPU. `device="cpu"` forces CPU. `device="gpu"` requires working GPU execution and raises an error when it cannot run. Automatic fallback reports its cause in `warnings`. The result includes `runtime.device`, `runtime.backend` and the observed DirectML graph counts.

On Windows the default setup installs CPU PyTorch plus [ONNX Runtime DirectML 1.24.4](https://pypi.org/project/onnxruntime-directml/). DirectML uses a compatible DirectX 12 GPU through the existing driver. It requests a high-performance hardware GPU from Windows using [DXCore device preferences](https://github.com/microsoft/onnxruntime/blob/v1.24.4/onnxruntime/core/providers/dml/dml_provider_factory.cc#L315-L389). The [DirectML session requirements](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html) include sequential execution and disabled memory patterns.

On systems with compatible NVIDIA drivers you can optionally run `./tools/sustainability/setup-plan-ai.ps1 -Cuda cu128`. Choose `cu126`, `cu128` or `cu130` according to the supported [PyTorch 2.10 build](https://pytorch.org/get-started/previous-versions/). This downloads a larger PyTorch runtime. The application uses the active CUDA device and tries DirectML if CUDA fails. Only Auto allows a CPU-only fallback. CUDA execution still needs verification on NVIDIA hardware.

The complete D-FINE ONNX graph produced incorrect confidences on this AMD machine. This matches the upstream [D-FINE issue 327](https://github.com/Peterande/D-FINE/issues/327). The implemented DirectML path therefore runs the convolutional backbone on GPU and the original encoder, decoder and postprocessor on CPU. Profiling verifies that a GPU graph actually executed. It is reported as `gpu-backbone-cpu-decoder`. The unused complete ONNX graph is not part of this implementation.

Inputs are limited to 3072px on each side, four inference tiles, one tile per batch and 200 accepted proposals. CPU inference uses at most four PyTorch threads. The local HTTP bridge owns job timeout and cancellation by terminating the worker process. GPU availability does not imply a performance guarantee, particularly for a single small sheet.

## API

`availability(model_dir=None)` checks local file and dependency presence without loading PyTorch or accessing the network. Its dictionary contains `available`, `model`, `missingAssets`, `missingDependencies` and a setup explanation in `reason`.

`analyse_rgba(rgba, width, height, metres_per_pixel, *, min_length=0.8, min_thickness=0.06, max_thickness=0.6, model_dir=None, device="auto")` returns `walls`, `truncated`, `model`, `runtime` and `warnings`. Wall endpoints use image pixels. Thickness uses metres and score lies between zero and one. Alpha is composited onto white, matching the browser. The browser's shared review and collaboration-aware authoring path owns accepting proposals into IFC.

## Verification

The following command runs geometry, validation and device-selection tests. The real-model test is skipped unless a private input is provided through the environment.

```powershell
& .venv-plan-ai/Scripts/python.exe -m unittest discover -s tools/sustainability -p test_plan_ai.py -v
```

For a private local plan, set `IFC_LITE_PLAN_AI_TEST_IMAGE` to its image path and `IFC_LITE_PLAN_AI_TEST_SCALE` to metres per pixel. Optional `IFC_LITE_PLAN_AI_TEST_ROI` contains four comma-separated crop coordinates. Set `IFC_LITE_PLAN_AI_TEST_DEVICE=gpu` to check observed GPU execution and compare proposals against CPU within one pixel. Socket connections are blocked for both model runs. No source image is committed by this test.

The supplied screenshot crop was exercised on CPU and on the AMD DirectML hybrid path on 2026-12-17. Both produced 58 proposals with network connections blocked. This proves execution and coordinate consistency on that input. It is not a segmentation accuracy benchmark or evidence that all proposed walls are correct. Acceptance still requires checking the original calibrated plans, wall widths, openings, text false positives and room boundaries before IFC authoring.
