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
            "origin": [0, 0, 0], "gapTolerance": 0, "sealOpenings": True}


def combine(*meshes):
    result = copy.deepcopy(meshes[0])
    for mesh in meshes[1:]:
        offset = len(result["positions"]) // 3
        result["positions"].extend(mesh["positions"])
        result["indices"].extend(value + offset for value in mesh["indices"])
    return result


def pierced_wall(width=2., height=1., pane_width=None):
    """Four pieces, two continuous wall faces, one through-opening and an optional pane."""
    left, right = 2 - width / 2, 2 + width / 2
    bottom, top = 1.5 - height / 2, 1.5 + height / 2
    wall = combine(cube((0, 0, 0), (left, .25, 3)), cube((right, 0, 0), (4, .25, 3)),
                   cube((left, 0, 0), (right, .25, bottom)), cube((left, 0, top), (right, .25, 3)))
    wall["parts"] = [dict(firstTriangle=0, triangleCount=48, ifcType="IfcWall", elementId=1)]
    if pane_width:
        pane = cube((left, .10, bottom), (left + pane_width, .15, top))
        wall = combine(wall, pane)
        wall["parts"].append(dict(firstTriangle=48, triangleCount=12, ifcType="IfcWindow",
                                  elementId=2, hostElementId=1))
    v = np.reshape(wall["positions"], (-1, 3))
    v[:, 1] += .5 * v[:, 2]
    wall["positions"] = v.ravel().tolist()
    return wall


class CfdTests(unittest.TestCase):
    def assert_closed(self, result, volume=None):
        report = result["diagnostics"]
        self.assertTrue(report["watertight"], report)
        self.assertEqual(report["boundaryEdges"], 0)
        self.assertEqual(report["nonManifoldEdges"], 0)
        self.assertEqual(report["orientationErrors"], 0)
        self.assertEqual(report["selfIntersections"], 0)
        self.assertEqual(report["nonManifoldVertices"], 0)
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

    def test_member_and_small_proxy_survive_alongside_other_architecture(self):
        source = combine(cube(), cube((3, 0, 0), (3.125, .25, 2)),
                         cube((4, 0, 0), (4.25, .25, .5)), cube((5, 0, 0), (6, 1, 1)))
        source["parts"] = [dict(firstTriangle=i * 12, triangleCount=12, ifcType=kind)
                           for i, kind in enumerate(("IfcWall", "IfcMember", "IfcBuildingElementProxy", "IfcFurniture"))]
        result = build(source)
        self.assert_closed(result, 8 + .125 * .25 * 2 + .25 * .25 * .5)
        self.assertEqual(result["diagnostics"]["components"], 3)
        self.assertEqual(result["diagnostics"]["excludedClasses"], {"IfcFurniture": 12})
        all_parts = build(dict(source, filterDetails=False))
        self.assert_closed(all_parts, result["diagnostics"]["volume"] + 1)
        self.assertEqual(all_parts["diagnostics"]["components"], 4)
        self.assertEqual(all_parts["diagnostics"]["excludedTriangles"], 0)
        with self.assertRaises(ValueError):
            build(dict(source, filterDetails="false"))

    def test_near_coplanar_roof_heights_do_not_depend_on_mesh_arrival_order(self):
        a = cube()
        b = cube((4, 0, 0), (6, 2, 2.002))
        outputs = [build(combine(*meshes)) for meshes in [(a, b), (b, a)]]
        for result in outputs:
            self.assert_closed(result)
        roofs = [max(result["positions"][2::3]) for result in outputs]
        self.assertEqual(roofs[0], roofs[1])
        self.assertEqual(outputs[0]["diagnostics"]["volume"], outputs[1]["diagnostics"]["volume"])

    def test_small_rooftop_volume_survives_even_with_large_hole_tolerance(self):
        source = combine(cube(), cube((.25, .25, 2), (.75, .75, 3)))
        self.assert_closed(build(dict(source, gapTolerance=1.)), 8.25)

    def test_wall_lean_between_overhanging_slabs_survives_at_default_settings(self):
        # The former XY envelope returned a watertight 23.8 m^3 box here.
        wall = cube((0, 0, 0), (4, .25, 3))
        points = np.reshape(wall["positions"], (-1, 3))
        points[4:, 1] += 1.5
        wall["positions"] = points.ravel().tolist()
        source = combine(wall, cube((0, 0, 3), (4, 1.75, 3.2)), cube((0, 0, -.2), (4, 1.75, 0)))
        del source["gapTolerance"]
        result = build(source)
        self.assert_closed(result, 5.8)
        out = np.reshape(result["positions"], (-1, 3))[np.reshape(result["indices"], (-1, 3))]
        for y in (0., .25):
            side = out[np.all(np.isclose(out[:, :, 1] - .5 * out[:, :, 2], y), axis=1)]
            a, b, c = side.transpose(1, 0, 2)
            self.assertAlmostEqual(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2,
                                   4 * np.hypot(3, 1.5), places=5)

    def test_near_vertical_source_faces_are_preserved(self):
        wall = cube((0, 0, 0), (4, .25, 3))
        points = np.reshape(wall["positions"], (-1, 3))
        points[4:, 1] += .045
        wall["positions"] = points.ravel().tolist()
        result = build(dict(wall, gapTolerance=.5))
        self.assert_closed(result, 3)
        out = np.reshape(result["positions"], (-1, 3))
        np.testing.assert_allclose(np.unique(out[out[:, 2] == 3, 1]), [.045, .295], atol=1e-6)

    def test_linked_opening_repairs_both_slanted_faces_without_retaining_reveals(self):
        wall = pierced_wall(pane_width=2)
        result = build(wall)
        self.assert_closed(result, 3)
        self.assertEqual(result["diagnostics"]["sealedOpenings"], 1)
        self.assertEqual(result["diagnostics"]["patchedHoles"], 0)
        points = np.reshape(result["positions"], (-1, 3))
        np.testing.assert_array_equal(np.unique(points[:, 1] - .5 * points[:, 2]), [0, .25])
        # Without the cap, the window fills just 5 cm of the 25 cm depth.
        self.assert_closed(build(dict(wall, sealOpenings=False)), 2.6)
        wall["parts"][-1]["hostElementId"] = 3
        self.assert_closed(build(wall), 2.6)

    def test_partial_infill_does_not_close_a_larger_passage(self):
        result = build(pierced_wall(pane_width=.6))
        self.assert_closed(result, 2.53)
        self.assertEqual(result["diagnostics"]["sealedOpenings"], 0)

    def test_small_unfilled_through_hole_uses_its_true_inclined_span(self):
        wall = pierced_wall(.5, .5)
        # Its longer dimension is sqrt(.5**2 + .25**2) in the facade.
        self.assert_closed(build(dict(wall, gapTolerance=.5)), 3 - .5 * .5 * .25)
        result = build(dict(wall, gapTolerance=.56))
        self.assert_closed(result, 3)
        self.assertEqual(result["diagnostics"]["patchedHoles"], 2)

    def test_patch_crosses_four_anonymous_solids_without_any_ifc_data(self):
        source = pierced_wall(.4, .4)
        del source["parts"]
        source.update(sealOpenings=False)
        self.assert_closed(build(source), 2.96)
        for parts in ([], [dict(firstTriangle=i * 12, triangleCount=12, elementId=i + 1,
                                ifcType="IfcBuildingElementProxy") for i in range(4)]):
            output = build(dict(source, parts=parts, gapTolerance=.5))
            self.assert_closed(output, 3)
            self.assertEqual(output["diagnostics"]["patchedHoles"], 2)
            self.assertEqual(output["diagnostics"]["sealedOpenings"], 0)
            self.assertEqual(output["diagnostics"]["extraction"], "source-faces")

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
        # Floor, ceiling and two sides leave a through-passage.
        self.assert_closed(build(dict(source, gapTolerance=1)), 12.16)
        closed = combine(source, cube((.2, 0, .2), (3.8, .2, 3.8)), cube((.2, 3.8, .2), (3.8, 4, 3.8)))
        self.assert_closed(build(closed), 64)

    def test_courtyard_stays_open(self):
        source = combine(cube((0, 0, 0), (1, 6, 3)), cube((5, 0, 0), (6, 6, 3)),
                         cube((1, 0, 0), (5, 1, 3)), cube((1, 5, 0), (5, 6, 3)))
        result = build(source)
        self.assert_closed(result, 60)
        self.assert_closed(build(dict(source, gapTolerance=2)), 60)

    def test_repair_span_applies_to_a_rim_in_its_own_plane(self):
        source = cube((0, 0, 0), (.5, .4, 1))
        del source["indices"][6:12]
        # Turn the open top into a sloping facade.
        points = np.reshape(source["positions"], (-1, 3))
        source["positions"] = (points @ np.array([[1, 0, 0], [0, .6, .8], [0, -.8, .6]])).ravel().tolist()
        for limit in (0., .49):
            result = build(dict(source, gapTolerance=limit))
            self.assertFalse(result["diagnostics"]["watertight"])
            self.assertEqual(result["diagnostics"]["boundaryEdges"], 4)
        result = build(dict(source, gapTolerance=.5))
        self.assert_closed(result, .2)
        self.assertEqual(result["diagnostics"]["patchedHoles"], 1)

    def test_distinct_closed_buildings_do_not_trigger_a_hole_repair(self):
        source = combine(cube(), cube((2.08, 0, 0), (4.08, 2, 2)))
        result = build(dict(source, gapTolerance=.1))
        self.assert_closed(result, 16)
        self.assertEqual(result["diagnostics"]["components"], 2)

    def test_subdivision_collapsed_in_stl_does_not_force_approximate_wrap(self):
        source = cube()
        # Split both triangles touching edge 1-2 near vertex 2. At 2 m
        # these two ordinates have the same nearest Float32 representation.
        source["positions"].extend([2, 2 - 1e-8, 0])
        source["indices"][18:21] = [1, 8, 6, 8, 2, 6]
        source["indices"][0:3] = [0, 2, 8, 0, 8, 1]
        output = build(dict(source, gapTolerance=1.))
        self.assert_closed(output, 8)
        self.assertEqual(output["diagnostics"]["collapsedAtStlPrecision"], 2)
        self.assertEqual(output["diagnostics"]["extraction"], "source-faces")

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
        for name in ("sealOpenings", "filterDetails"):
            with self.assertRaisesRegex(ValueError, "boolean"):
                build(dict(cube(), **{name: 1}))
        for invalid in [dict(firstTriangle=46), dict(elementId=1), dict(hostElementId=True)]:
            source = pierced_wall(pane_width=2)
            source["parts"][-1].update(invalid)
            with self.assertRaises(ValueError):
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

    def test_checkerboard_roof_keeps_source_corners_even_when_a_touching_edge_blocks_export(self):
        source = combine(cube((0, 0, 0), (2, 2, 1)), cube((0, 0, 1), (1, 1, 3)),
                         cube((1, 1, 1), (2, 2, 3)))
        direct = build(source)
        self.assertFalse(direct["diagnostics"]["watertight"])
        self.assertGreater(direct["diagnostics"]["nonManifoldEdges"], 0)
        source["gapTolerance"] = .1
        result = build(source)
        self.assertFalse(result["diagnostics"]["watertight"])
        self.assertEqual(result["diagnostics"]["extraction"], "source-faces")
        self.assertEqual(result["diagnostics"]["nonManifoldEdges"], 1)
        self.assertEqual(result["diagnostics"]["volume"], 8)
        self.assertEqual(set(result["positions"]), {0, 1, 2, 3})

    def test_large_exterior_retains_original_leaning_faces_and_removes_hidden_solids(self):
        # Exercise the actual dispatch boundary, not a mock of the intersector.
        source = cube((0, 0, 0), (12, 12, 12))
        for i in range(2100):
            low = .1 + np.array([i % 15, (i // 15) % 15, i // 225]) * .7
            small = cube(low, low + .2)
            offset = len(source["positions"]) // 3
            source["positions"].extend(small["positions"])
            source["indices"].extend(index + offset for index in small["indices"])
        vertices = np.reshape(source["positions"], (-1, 3))
        vertices[:, 1] += .32456789125 * vertices[:, 2]
        source["positions"] = vertices.ravel().tolist()
        result = build(source)
        self.assertEqual(result["diagnostics"]["extraction"], "exposed-components")
        self.assertEqual(result["diagnostics"]["occludedTriangles"], 2100 * 12)
        self.assertEqual(result["diagnostics"]["outputTriangles"], 12)
        self.assertEqual(set(map(tuple, np.reshape(result["positions"], (-1, 3)))), set(map(tuple, vertices[:8])))
        self.assert_closed(result, 12**3)
        from cfd import clean
        panels = clean(result)
        self.assertEqual(panels["diagnostics"]["extraction"], "exposed-panels")
        self.assertEqual(panels["diagnostics"]["occludedTriangles"], 2100 * 12)
        self.assert_closed(panels, 12**3)

    def test_split_open_panels_keeps_both_source_planes_and_total_area(self):
        from cfd import clean
        mesh = dict(version=1, positions=[0, 0, 0, 2, 0, 0, 0, 2, 0, .5, 0, -1, .5, 0, 1, .5, 2, 0],
                    indices=[0, 1, 2, 3, 4, 5], gapTolerance=0.)
        preview = build(mesh)
        self.assertAlmostEqual(preview["diagnostics"]["area"], 4.)
        self.assertEqual(preview["diagnostics"]["outputTriangles"], 2)
        result = clean(clean(preview))
        triangles = np.reshape(result["positions"], (-1, 3))[np.reshape(result["indices"], (-1, 3))]
        self.assertGreater(len(triangles), 2)
        self.assertAlmostEqual(result["diagnostics"]["area"], 4.)
        self.assertFalse(result["diagnostics"]["watertight"])
        self.assertTrue(all(np.all(t[:, 0] == .5) or np.all(t[:, 2] == 0) for t in triangles))


if __name__ == "__main__":
    unittest.main()
