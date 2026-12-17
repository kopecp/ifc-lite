# SPDX-License-Identifier: MPL-2.0
"""Local accelerator selection, with observed DirectML execution and clear fallback."""
import hashlib
import importlib.util
import json
import tempfile
from contextlib import redirect_stdout
from pathlib import Path
import sys


def select_backend(device, cuda, directml, exported):
    if device not in ("auto", "cpu", "gpu"):
        raise ValueError("device must be auto, cpu or gpu.")
    if device == "cpu":
        return "cpu", ""
    if cuda:
        return "cuda", ""
    if directml and exported:
        return "directml", ""
    reason = "No usable CUDA runtime or installed DirectML ONNX model was found."
    if device == "gpu":
        raise RuntimeError(reason + " Run setup-plan-ai.ps1 with GPU support.")
    return "cpu", reason


class DirectMLModel:
    """The upstream inference callable contract backed by a batch-one ONNX graph."""
    def __init__(self, directory: Path, revision: str, profile_dir: str, torch_model):
        import onnxruntime as ort
        provenance = json.loads((directory / "backbone.onnx.json").read_text(encoding="utf-8"))
        with (directory / "backbone.onnx").open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if provenance.get("revision") != revision or provenance.get("sha256") != digest:
            raise RuntimeError("The local ONNX export failed integrity verification. Export it again.")
        options = ort.SessionOptions()
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.intra_op_num_threads = 2
        options.enable_profiling = True
        options.profile_file_prefix = str(Path(profile_dir) / "directml")
        # Ask DXCore for a high-performance hardware GPU, including on hybrid laptops.
        preferences = {"device_filter": "gpu", "performance_preference": "high_performance"}
        self.session = ort.InferenceSession(str(directory / "backbone.onnx"), sess_options=options,
            providers=[("DmlExecutionProvider", preferences), "CPUExecutionProvider"])
        self.session.disable_fallback()
        if "DmlExecutionProvider" not in self.session.get_providers():
            raise RuntimeError("ONNX Runtime did not initialize DirectML on a GPU.")
        self.execution = None
        self.torch_model = torch_model

    def __call__(self, images, original_sizes):
        import torch
        result = self.session.run(["features_8", "features_16", "features_32"],
            {"images": images.detach().cpu().numpy()})
        if self.execution is None:
            trace = Path(self.session.end_profiling())
            events = json.loads(trace.read_text(encoding="utf-8"))
            providers = [event.get("args", {}).get("provider") for event in events]
            self.execution = {"gpuNodes": providers.count("DmlExecutionProvider"),
                              "cpuNodes": providers.count("CPUExecutionProvider")}
            trace.unlink()
            if self.execution["gpuNodes"] == 0:
                raise RuntimeError("DirectML completed without executing a GPU node.")
        # DirectML gives incorrect D-FINE decoder results upstream (#327).
        # Keep the exported convolutional backbone on GPU and run the original
        # encoder/decoder and postprocessor on CPU, preserving trained semantics.
        features = [torch.from_numpy(value) for value in result]
        output = self.torch_model.model.decoder(self.torch_model.model.encoder(features))
        return self.torch_model.postprocessor(output, original_sizes)


def infer_local(image, directory, device, revision, load):
    import torch
    ort = None
    provider_error = ""
    if device != "cpu" and importlib.util.find_spec("onnxruntime") is not None:
        try:
            import onnxruntime as ort
        except Exception as error:
            provider_error = f"DirectML runtime could not load. {type(error).__name__}: {str(error)[:200]}"
            if device == "gpu" and not torch.cuda.is_available():
                raise RuntimeError(provider_error) from error
    directml = ort is not None and "DmlExecutionProvider" in ort.get_available_providers()
    exported = (directory / "backbone.onnx").is_file() and (directory / "backbone.onnx.json").is_file()
    backend, fallback = select_backend(device, device != "cpu" and torch.cuda.is_available(), directml, exported)
    warnings = [f"GPU fallback to CPU. {provider_error or fallback}"] if fallback else []
    candidates = [backend]
    if backend == "cuda" and directml and exported:
        candidates.append("directml")
    if device == "auto" and backend != "cpu":
        candidates.append("cpu")
    for candidate in candidates:
        try:
            detections, runtime, messages = _execute(image, directory, candidate, revision, load)
            return detections, runtime, [*warnings, *messages]
        except Exception as error:
            if candidate == candidates[-1]:
                raise
            warnings.append(f"{candidate} failed. {type(error).__name__}: {str(error)[:250]}")
            if candidate == candidates[-2] and candidates[-1] == "cpu":
                warnings.append("GPU fallback to CPU.")


def _execute(image, directory, backend, revision, load):
    import torch
    warnings = []
    with redirect_stdout(sys.stderr):
        if backend == "directml":
            inference, torch_model, metadata = load(str(directory), "cpu")
            with tempfile.TemporaryDirectory(prefix="ifclite-dml-") as profile_dir:
                model = DirectMLModel(directory, revision, profile_dir, torch_model)
                detections = inference.detect(model, image, metadata, "cpu", batch_size=1, drop_truncated=True)
                runtime = {"device": "gpu", "backend": "onnxruntime-directml", "partition": "gpu-backbone-cpu-decoder", **model.execution}
                warnings.append(f"DirectML GPU backbone used ({runtime['gpuNodes']} GPU nodes). Encoder, decoder and postprocessing run on CPU.")
                return detections, runtime, warnings
        inference, model, metadata = load(str(directory), backend)
        detections = inference.detect(model, image, metadata, backend, batch_size=1, drop_truncated=True)
        runtime = {"device": "cpu" if backend == "cpu" else "gpu", "backend": "pytorch-" + backend}
        warnings.append("CPU inference used." if backend == "cpu" else f"CUDA GPU used ({torch.cuda.get_device_name()}).")
        return detections, runtime, warnings
