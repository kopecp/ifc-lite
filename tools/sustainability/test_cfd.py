# SPDX-License-Identifier: MPL-2.0
"""CFD topology invariants over exact synthetic obstacle fixtures."""
import copy
import unittest
import numpy as np
from cfd import build


def cube(lo=(0, 0, 0), hi=(2, 2, 2)):
    points = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]],
              [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]]
    faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
             [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
    return {"version": 1, "positions": np.array(points).ravel().tolist(), "indices": np.array(faces).ravel().tolist(),
            "origin": [0, 0, 0], "cellSize": 0.2, "closingRadius": 0}


def combine(*meshes):
    result = copy.deepcopy(meshes[0])
    for mesh in meshes[1:]:
        offset = len(result["positions"]) // 3
        result["positions"].extend(mesh["positions"])
        result["indices"].extend(value + offset for value in mesh["indices"])
    return result


class CfdTests(unittest.TestCase):
    def assert_closed(self, result):
        report = result["diagnostics"]
        self.assertTrue(report["watertight"])
        self.assertEqual(report["boundaryEdges"], 0)
        self.assertEqual(report["nonManifoldEdges"], 0)
        self.assertEqual(report["orientationErrors"], 0)
        self.assertGreater(report["volume"], 0)
        # Independently count the triangle edge incidence from the response.
        counts = {}
        faces = np.array(result["indices"]).reshape(-1, 3)
        for a, b, c in faces:
            for edge in ((a, b), (b, c), (c, a)):
                key = tuple(sorted(edge))
                counts[key] = counts.get(key, 0) + 1
        self.assertEqual(set(counts.values()), {2})

    def test_cube_has_closed_outward_shell_and_expected_expansion(self):
        result = build(cube())
        self.assert_closed(result)
        self.assertEqual(result["diagnostics"]["components"], 1)
        self.assertGreater(result["diagnostics"]["filledInteriorCells"], 0)
        points = np.array(result["positions"]).reshape(-1, 3)
        self.assertTrue(np.all(points.min(axis=0) >= -0.21))
        self.assertTrue(np.all(points.max(axis=0) <= 2.21))
        self.assertGreater(result["diagnostics"]["volume"], 8)
        self.assertLess(result["diagnostics"]["volume"], 14)

    def test_federated_overlap_merges_but_wide_passage_remains(self):
        united = build(combine(cube(), cube((1, 0, 0), (3, 2, 2))))
        self.assert_closed(united)
        self.assertEqual(united["diagnostics"]["components"], 1)
        separated = build(combine(cube(), cube((4, 0, 0), (6, 2, 2))))
        self.assert_closed(separated)
        self.assertEqual(separated["diagnostics"]["components"], 2)

    def test_courtyard_remains_open_to_sky(self):
        courtyard = combine(cube((0, 0, 0), (1, 6, 3)), cube((5, 0, 0), (6, 6, 3)),
                            cube((1, 0, 0), (5, 1, 3)), cube((1, 5, 0), (5, 6, 3)))
        result = build(courtyard)
        self.assert_closed(result)
        points = np.array(result["positions"]).reshape(-1, 3)
        envelope_volume = float(np.prod(points.max(axis=0) - points.min(axis=0)))
        self.assertGreater(envelope_volume - result["diagnostics"]["volume"], 25)
        # Inner facade surfaces must survive, rather than a bounding box wrap.
        self.assertTrue(np.any((points[:, 0] > 1) & (points[:, 0] < 1.3) & (points[:, 1] > 2) & (points[:, 1] < 4)))

    def test_explicit_closing_radius_can_merge_a_narrow_gap(self):
        source = combine(cube(), cube((2.8, 0, 0), (4.8, 2, 2)))
        self.assertEqual(build(source)["diagnostics"]["components"], 2)
        source["closingRadius"] = 0.4
        result = build(source)
        self.assert_closed(result)
        self.assertEqual(result["diagnostics"]["components"], 1)
        self.assertEqual(result["diagnostics"]["closingRadius"], 0.4)

    def test_finer_resolution_preserves_more_detail_and_origin_is_metadata(self):
        coarse = cube()
        coarse["cellSize"] = 0.5
        fine = cube()
        fine["origin"] = [500000, 6000000, 120]
        a, b = build(coarse), build(fine)
        self.assertLess(a["diagnostics"]["outputTriangles"], b["diagnostics"]["outputTriangles"])
        self.assertEqual(b["origin"], fine["origin"])
        self.assertLess(max(b["positions"]), 3)

    def test_open_input_yields_thickened_surface_without_claiming_interior_fill(self):
        source = cube()
        source["indices"] = source["indices"][:6]
        result = build(source)
        self.assert_closed(result)
        self.assertEqual(result["diagnostics"]["filledInteriorCells"], 0)
        self.assertEqual(result["diagnostics"]["selfIntersections"], "not_checked")

    def test_invalid_indices_and_large_grid_fail_before_partial_output(self):
        source = cube()
        source["indices"][0] = 100
        with self.assertRaisesRegex(ValueError, "indices"):
            build(source)
        large = cube((0, 0, 0), (100, 100, 100))
        with self.assertRaisesRegex(ValueError, "Voxel budget"):
            build(large)


if __name__ == "__main__":
    unittest.main()
