# SPDX-License-Identifier: MPL-2.0
"""Geometry contract tests and an opt-in real local-model test.

Run python -m unittest discover -s tools/sustainability -p test_plan_ai.py -v.
Set IFC_LITE_PLAN_AI_TEST_IMAGE to a private local PNG for the model test.
"""
import json
import math
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import plan_ai
from plan_ai_runtime import select_backend


def wall(box, score=0.8, category=1):
    return {"category_id": category, "bbox": box, "score": score}


def proposals(detections, **options):
    config = dict(width=256, height=256, metres_per_pixel=0.01,
                  min_length=0.4, min_thickness=0.06, max_thickness=0.6)
    config.update(options)
    return plan_ai.proposals_from_detections(detections, **config)


class ProposalGeometryTests(unittest.TestCase):
    def test_scale_normalization_respects_tile_budget_and_original_coordinates(self):
        scale = 31.5 / 693
        size = plan_ai.inference_size(694, 980, scale)
        self.assertEqual(size, (2175, 3072))
        self.assertEqual(plan_ai.inference_size(694, 980, .01), (694, 980))
        self.assertEqual(plan_ai.inference_size(3072, 694, .05), (3072, 694))
        self.assertEqual(plan_ai.inference_size(10, 10, 1), (40, 40))
        sx, sy = size[0] / 694, size[1] / 980
        raw = [wall([100 * sx, 10 * sy, 11 * sx, 200 * sy])]
        boxes = plan_ai.page_detections(raw, (694, 980), size)
        result, _ = proposals(boxes, width=694, height=980, metres_per_pixel=scale)
        self.assertAlmostEqual(result[0]["a"][0], 105.5)
        self.assertAlmostEqual(result[0]["b"][1], 210)
        self.assertAlmostEqual(result[0]["thickness"], .5)

    def test_device_policy_prefers_gpu_and_reports_missing_acceleration(self):
        self.assertEqual(select_backend("auto", True, True, True), ("cuda", ""))
        self.assertEqual(select_backend("auto", False, True, True), ("directml", ""))
        self.assertEqual(select_backend("cpu", True, True, True), ("cpu", ""))
        backend, reason = select_backend("auto", False, True, False)
        self.assertEqual(backend, "cpu")
        self.assertIn("ONNX", reason)
        with self.assertRaises(RuntimeError):
            select_backend("gpu", False, False, False)
        with self.assertRaises(ValueError):
            select_backend("other", False, False, False)

    def test_horizontal_and_vertical_metric_axes(self):
        result, truncated = proposals([wall([20, 40, 180, 10]), wall([230, 20, 12, 180])])
        self.assertFalse(truncated)
        self.assertEqual(result, [
            {"a": [236, 20], "b": [236, 200], "thickness": 0.12, "score": 0.8},
            {"a": [20, 45], "b": [200, 45], "thickness": 0.1, "score": 0.8},
        ])

    def test_scale_changes_thickness_and_physical_length_filter(self):
        result, _ = proposals([wall([20, 40, 100, 10])], metres_per_pixel=0.02)
        self.assertEqual(result[0]["thickness"], 0.2)
        self.assertEqual(proposals([wall([20, 40, 100, 10])], min_length=1.1)[0], [])

    def test_keeps_best_duplicate_but_not_adjacent_walls(self):
        result, _ = proposals([wall([20, 40, 180, 10], 0.7), wall([21, 41, 178, 10], 0.9),
                               wall([20, 65, 180, 10], 0.8)])
        self.assertEqual([entry["score"] for entry in result], [0.9, 0.8])
        self.assertEqual(result[1]["a"], [20, 70])

    def test_clips_page_edges_and_rejects_non_wall_or_unusable_boxes(self):
        invalid = [wall([20, 40, 180, 10], category=2), wall([20, 40, 10, 10]),
                   wall([20, 40, -180, 10]), wall([math.nan, 40, 180, 10]),
                   wall([20, 40, 180, 10], score=math.inf), wall([20, 40, 180, 10], score=None),
                   wall([300, 40, 180, 10]), wall([20, 40, 180, 2]), wall([20, 40, 180, 80])]
        result, _ = proposals(invalid + [wall([-20, 40, 220, 10])])
        self.assertEqual(result, [{"a": [0, 45], "b": [200, 45], "thickness": 0.1, "score": 0.8}])

    def test_caps_unique_proposals_and_reports_truncation(self):
        result, truncated = proposals([wall([0, i * 12, 100, 6]) for i in range(220)], height=3072)
        self.assertEqual(len(result), 200)
        self.assertTrue(truncated)

    def test_validation_precedes_model_import_or_asset_access(self):
        bad = [(b"", 10, 10, 0.01), (b"", 0, 10, 0.01), (b"", 3073, 10, 0.01),
               (b"\xff" * 4, 1, 1, 0), (b"\xff" * 4, 1, 1, math.nan)]
        for rgba, width, height, scale in bad:
            with self.subTest(width=width, height=height, scale=scale), self.assertRaises(ValueError):
                plan_ai.analyse_rgba(rgba, width, height, scale, model_dir="missing-model")

    def test_missing_model_status_is_explicit_and_does_not_import_torch(self):
        with tempfile.TemporaryDirectory() as empty:
            code = ("import json,sys; import plan_ai; "
                    "print(json.dumps([plan_ai.availability(sys.argv[1]), 'torch' in sys.modules]))")
            result = subprocess.run([sys.executable, "-c", code, empty], cwd=Path(__file__).parent,
                                    capture_output=True, text=True, check=True)
        status, imported = json.loads(result.stdout)
        self.assertFalse(imported)
        self.assertFalse(status["available"])
        self.assertIn("model.safetensors", status["missingAssets"])
        self.assertIn("setup-plan-ai.ps1", status["reason"])


class LocalModelTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("IFC_LITE_PLAN_AI_TEST_IMAGE"),
                         "Set IFC_LITE_PLAN_AI_TEST_IMAGE to test installed weights with a real local plan.")
    def test_real_plan_inference_succeeds_with_network_connections_blocked(self):
        from PIL import Image
        source = Path(os.environ["IFC_LITE_PLAN_AI_TEST_IMAGE"])
        image = Image.open(source).convert("RGBA")
        roi = os.environ.get("IFC_LITE_PLAN_AI_TEST_ROI")
        if roi:
            image = image.crop(tuple(int(value) for value in roi.split(",")))
        scale = float(os.environ.get("IFC_LITE_PLAN_AI_TEST_SCALE", "0.01"))
        device = os.environ.get("IFC_LITE_PLAN_AI_TEST_DEVICE", "cpu")
        def network_forbidden(*_args, **_kwargs):
            raise AssertionError("Inference attempted a network connection.")
        with patch.object(socket.socket, "connect", network_forbidden), patch.object(socket, "create_connection", network_forbidden):
            result = plan_ai.analyse_rgba(image.tobytes(), image.width, image.height, scale, device=device)
            reference = plan_ai.analyse_rgba(image.tobytes(), image.width, image.height, scale, device="cpu") if device == "gpu" else None
        self.assertGreater(len(result["walls"]), 0, "The provided real plan must yield reviewable proposals.")
        self.assertLessEqual(len(result["walls"]), 200)
        self.assertEqual(result["model"]["revision"], plan_ai.REVISION)
        if device == "gpu":
            self.assertEqual(result["runtime"]["device"], "gpu")
            if result["runtime"]["backend"] == "onnxruntime-directml":
                self.assertGreater(result["runtime"]["gpuNodes"], 0)
            # The full D-FINE ONNX graph has a reported DirectML regression
            # (Peterande/D-FINE#327). The hybrid graph must preserve real-plan
            # CPU axes within a source pixel, including confidence and width.
            matched = 0
            for expected in reference["walls"]:
                if any(max(abs(actual[end][axis] - expected[end][axis]) for end in ("a", "b") for axis in (0, 1)) <= 1
                       and abs(actual["thickness"] - expected["thickness"]) <= scale
                       and abs(actual["score"] - expected["score"]) <= 0.01 for actual in result["walls"]):
                    matched += 1
            self.assertGreaterEqual(matched, len(reference["walls"]) * 0.95)
            self.assertLessEqual(abs(len(reference["walls"]) - len(result["walls"])), 2)
        if device == "cpu":
            self.assertEqual(result["runtime"]["device"], "cpu")
        for proposal in result["walls"]:
            for point in (proposal["a"], proposal["b"]):
                self.assertTrue(0 <= point[0] <= image.width and 0 <= point[1] <= image.height)
            self.assertTrue(0.06 <= proposal["thickness"] <= 0.6)
            self.assertTrue(0 <= proposal["score"] <= 1)
        print(f"\nReal local AI inference produced {len(result['walls'])} proposals with network blocked. Runtime {result['runtime']}")


if __name__ == "__main__":
    unittest.main()
