# SPDX-License-Identifier: MPL-2.0
"""CFD topology invariants over exact synthetic obstacle fixtures."""
import copy
import json
import struct
import unittest
import numpy as np
from cfd import build, decode
from cfd_regularize import nonmanifold_vertices


def cube(lo=(0, 0, 0), hi=(2, 2, 2)):
    points = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]],
              [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]]
    faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
             [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
    return {"version": 1, "positions": np.array(points).ravel().tolist(), "indices": np.array(faces).ravel().tolist(),
            "origin": [0, 0, 0], "detailTolerance": 0.001, "gapTolerance": 0, "preserveCourtyards": True}


def combine(*meshes):
    result = copy.deepcopy(meshes[0])
    for mesh in meshes[1:]:
        offset = len(result["positions"]) // 3
        result["positions"].extend(mesh["positions"])
        result["indices"].extend(value + offset for value in mesh["indices"])
    return result


class CfdTests(unittest.TestCase):
    def assert_closed(self, result, volume=None):
        report = result["diagnostics"]
        self.assertTrue(report["watertight"], report)
        self.assertEqual(report["boundaryEdges"], 0)
        self.assertEqual(report["nonManifoldEdges"], 0)
        self.assertEqual(report["orientationErrors"], 0)
        self.assertGreater(report["volume"], 0)
        counts = {}
        for a, b, c in np.array(result["indices"]).reshape(-1, 3):
            for edge in ((a, b), (b, c), (c, a)):
                key = tuple(sorted(edge))
                counts[key] = counts.get(key, 0) + 1
        self.assertEqual(set(counts.values()), {2})
        if volume is not None:
            self.assertAlmostEqual(report["volume"], volume, places=4)

    def test_cube_preserves_original_planes_corners_and_volume(self):
        result = build(cube())
        self.assert_closed(result, 8)
        self.assertEqual(result["diagnostics"]["outputTriangles"], 12)
        points = np.array(result["positions"]).reshape(-1, 3)
        np.testing.assert_array_equal(points.min(axis=0), [0, 0, 0])
        np.testing.assert_array_equal(points.max(axis=0), [2, 2, 2])
        self.assertEqual(set(np.unique(points)), {0, 2})

    def test_near_coplanar_roof_heights_do_not_depend_on_mesh_arrival_order(self):
        a = cube()
        b = cube((4, 0, 0), (6, 2, 2.002))
        outputs = [build(dict(combine(*meshes), detailTolerance=.05)) for meshes in [(a, b), (b, a)]]
        for result in outputs:
            self.assert_closed(result)
        roofs = [max(result["positions"][2::3]) for result in outputs]
        self.assertEqual(roofs[0], roofs[1])
        self.assertEqual(outputs[0]["diagnostics"]["volume"], outputs[1]["diagnostics"]["volume"])

    def test_manual_area_filter_controls_small_rooftop_volumes(self):
        source = combine(cube(), cube((.25, .25, 2), (.75, .75, 3)))
        self.assert_closed(build(source), 8.25)
        coarse = build(dict(source, minimumPlaneArea=1))
        self.assert_closed(coarse, 8)
        self.assertFalse(coarse["diagnostics"]["automaticPlaneArea"])
        self.assertGreater(coarse["diagnostics"]["omittedSmallPlanes"], 0)
        for area in (0, .1, .25):
            self.assert_closed(build(dict(source, minimumPlaneArea=area)), 8.25)
        for area in (-1, True, None, float("inf"), 99):
            with self.assertRaises(ValueError):
                build(dict(source, minimumPlaneArea=area))

    def test_overlap_removes_internal_faces_and_separate_buildings_stay_separate(self):
        merged = build(combine(cube(), cube((1, 0, 0), (3, 2, 2))))
        self.assert_closed(merged, 12)
        self.assertEqual(merged["diagnostics"]["components"], 1)
        separate = build(combine(cube(), cube((4, 0, 0), (6, 2, 2))))
        self.assert_closed(separate, 16)
        self.assertEqual(separate["diagnostics"]["components"], 2)

    def test_enclosed_room_fills_without_expanding_exterior(self):
        source = combine(cube((0, 0, 0), (4, 4, .2)), cube((0, 0, 3.8), (4, 4, 4)),
                         cube((0, 0, .2), (.2, 4, 3.8)), cube((3.8, 0, .2), (4, 4, 3.8)))
        self.assert_closed(build(source), 64)

    def test_courtyard_and_explicit_hole_filling(self):
        source = combine(cube((0, 0, 0), (1, 6, 3)), cube((5, 0, 0), (6, 6, 3)),
                         cube((1, 0, 0), (5, 1, 3)), cube((1, 5, 0), (5, 6, 3)))
        result = build(source)
        self.assert_closed(result, 60)
        source["preserveCourtyards"] = False
        self.assert_closed(build(source), 108)

    def test_gap_tolerance_patches_only_the_requested_gap_and_keeps_mitre_corners(self):
        source = combine(cube(), cube((2.08, 0, 0), (4.08, 2, 2)))
        self.assertEqual(build(source)["diagnostics"]["components"], 2)
        source["gapTolerance"] = .1
        result = build(source)
        self.assert_closed(result, 4.08 * 2 * 2)
        self.assertEqual(result["diagnostics"]["components"], 1)
        source["gapTolerance"] = .05
        self.assertEqual(build(source)["diagnostics"]["components"], 2)

    def test_terrace_step_is_at_actual_height_with_conforming_vertical_edges(self):
        source = combine(cube((0, 0, 0), (6, 6, 2)), cube((1, 1, 2), (5, 5, 4)),
                         cube((2, 2, 4), (4, 4, 7)))
        result = build(source)
        self.assert_closed(result, 72 + 32 + 12)
        np.testing.assert_allclose(np.unique(np.array(result["positions"])[2::3]), [0, 2, 4, 7], atol=1e-10)

    def test_sloping_roof_and_cantilever_keep_original_source_planes(self):
        source = cube((0, 0, 0), (4, 2, 3))
        points = np.array(source["positions"], dtype=float).reshape(-1, 3)
        points[4:, 2] += points[4:, 0] * .5
        source["positions"] = points.ravel().tolist()
        result = build(source)
        self.assert_closed(result, 32)
        output = np.array(result["positions"]).reshape(-1, 3)
        roof = output[output[:, 2] > 0]
        np.testing.assert_allclose(roof[:, 2], 3 + .5 * roof[:, 0], atol=1e-5)
        cantilever = combine(cube((0, 0, 0), (2, 2, 4)), cube((2, 0, 3), (4, 2, 4)))
        self.assert_closed(build(cantilever), 20)

    def test_source_has_no_250000_triangle_limit(self):
        source = cube()
        source["indices"] *= 21000
        result = build(source)
        self.assert_closed(result, 8)
        self.assertEqual(result["diagnostics"]["inputTriangles"], 252000)

    def test_origin_does_not_change_local_geometry_and_degenerate_sheet_is_rejected(self):
        source = cube()
        source["origin"] = [500000, 6000000, 120]
        result = build(source)
        self.assert_closed(result, 8)
        self.assertEqual(result["origin"], source["origin"])
        self.assertLessEqual(max(result["positions"]), 2)
        source["indices"] = source["indices"][:6]
        with self.assertRaisesRegex(ValueError, "no volume"):
            build(source)

    def test_invalid_indices_and_options_fail_before_geometry(self):
        source = cube()
        source["indices"][0] = 100
        with self.assertRaisesRegex(ValueError, "indices"):
            build(source)
        source = cube()
        source["gapTolerance"] = float("nan")
        with self.assertRaisesRegex(ValueError, "finite"):
            build(source)

    def test_binary_transport_preserves_double_precision_and_checks_framing(self):
        source = cube()
        positions = np.asarray(source.pop("positions"), dtype="<f8")
        indices = np.asarray(source.pop("indices"), dtype="<u4")
        source.update(positionValues=len(positions), indexValues=len(indices))
        header = json.dumps(source).encode()
        start = ((16 + len(header) + 7) // 8) * 8
        packet = bytearray(start)
        packet[:8] = b"IFCCFD2\0"
        struct.pack_into("<I", packet, 8, len(header))
        packet[16:16 + len(header)] = header
        packet.extend(positions.tobytes())
        packet.extend(indices.tobytes())
        decoded = decode(packet)
        np.testing.assert_array_equal(decoded["positions"], positions)
        self.assert_closed(build(decoded), 8)
        with self.assertRaisesRegex(ValueError, "lengths"):
            decode(packet[:-1])
        with self.assertRaisesRegex(ValueError, "header"):
            decode(b"not a CFD request")

    def test_vertex_link_oracle_rejects_bowtie_even_with_two_faces_per_edge(self):
        tetrahedron = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]])
        other = np.where(tetrahedron == 0, 0, tetrahedron + 3)
        faces = np.vstack([tetrahedron, other])
        edges = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
        _, counts = np.unique(np.sort(edges, axis=1), return_counts=True, axis=0)
        self.assertEqual(set(counts), {2}, "Edge counts alone miss a point contact.")
        self.assertEqual(nonmanifold_vertices(faces), [0])

    def test_checkerboard_roof_steps_are_repaired_as_local_planar_patches(self):
        source = combine(cube((0, 0, 0), (2, 2, 1)), cube((0, 0, 1), (1, 1, 3)),
                         cube((1, 1, 1), (2, 2, 3)))
        source["detailTolerance"] = .05
        result = build(source)
        self.assert_closed(result)
        self.assertEqual(result["diagnostics"]["nonManifoldVertices"], 0)
        self.assertEqual(result["diagnostics"]["degenerateTriangles"], 0)
        self.assertGreater(len(result["diagnostics"]["repairs"]), 0)
        self.assertLess(abs(result["diagnostics"]["volume"] - 8), .05)


if __name__ == "__main__":
    unittest.main()
