# SPDX-License-Identifier: MPL-2.0
"""Local manual repairs must follow the picked geometry and leave other holes alone."""
import copy
import json
import struct
import unittest
import numpy as np
from cfd import build
from test_cfd import combine, cube, pierced_wall
from worker import run


def request(payload, operation):
    metadata = dict(payload, operation=operation)
    positions = np.asarray(metadata.pop("positions"), dtype="<f8")
    indices = np.asarray(metadata.pop("indices"), dtype="<u4")
    metadata.update(positionValues=positions.size, indexValues=indices.size)
    header = json.dumps(metadata).encode()
    packet = struct.pack("<8sI4x", b"IFCCFD2\0", len(header)) + header
    packet += bytes(-len(packet) % 8) + positions.tobytes() + indices.tobytes()
    return run("/v1/cfd", {}, packet)


def propose(payload):
    return request(payload, "propose")


def repair(payload):
    return request(payload, "repair")


def vertex(mesh, *point):
    match, = np.flatnonzero(np.all(np.isclose(np.reshape(mesh["positions"], (-1, 3)), point), axis=1))
    return int(match)


def missing_top():
    source = cube()
    del source["indices"][6:12]
    return source


def triangles(mesh, indices):
    points = np.reshape(mesh["positions"], (-1, 3))
    return {tuple(sorted(map(tuple, tri))) for tri in points[np.reshape(indices, (-1, 3))]}


class CfdManualTests(unittest.TestCase):
    def assert_preview_matches(self, mesh, proposal, result):
        kept = np.delete(np.reshape(mesh["indices"], (-1, 3)), proposal["removedTriangles"], axis=0)
        expected = triangles(mesh, kept) | triangles(mesh, proposal["indices"])
        self.assertEqual(expected, triangles(result, result["indices"]))
        self.assertEqual(len(expected), result["diagnostics"]["outputTriangles"])
        json.dumps(proposal, allow_nan=False)
        json.dumps(result, allow_nan=False)

    def test_free_loop_finishes_the_whole_inclined_rim_without_moving_it(self):
        source = missing_top()
        source["origin"] = [500000, 6000000, 100]
        points = np.reshape(source["positions"], (-1, 3)).astype(float)
        points[:, 2] += .25 * points[:, 0]
        source["positions"] = points.ravel()
        mesh = build(source)
        self.assertEqual(mesh["diagnostics"]["boundaryEdges"], 4)
        a = vertex(mesh, 0, 0, 2)
        b = vertex(mesh, 2, 0, 2.5)
        c = vertex(mesh, 2, 2, 2.5)
        payload = dict(mesh, edges=[[c, b], [a, b]])
        original = copy.deepcopy(payload)
        proposal = propose(payload)
        self.assertEqual(payload, original)
        self.assertEqual(proposal["kind"], "boundary")
        self.assertEqual(len(proposal["indices"]), 6)
        self.assertEqual(proposal["removedTriangles"], [])
        self.assertEqual(proposal, propose(dict(payload, edges=[[a, b], [b, c]])))
        result = repair(payload)
        self.assert_preview_matches(mesh, proposal, result)
        self.assertEqual(result["origin"], source["origin"])
        self.assertEqual(result["positions"], mesh["positions"])
        report = result["diagnostics"]
        self.assertEqual(report["manualRepairs"], 1)
        self.assertEqual(report["boundaryEdges"], 0)
        self.assertEqual(report["volume"], 8)
        self.assertTrue(report["watertight"])
        self.assertEqual(report["warnings"], [])

    def test_partial_triangle_can_be_extended_or_applied_one_corner_at_a_time(self):
        mesh = build(missing_top())
        a = vertex(mesh, 0, 0, 2)
        b = vertex(mesh, 2, 0, 2)
        c = vertex(mesh, 2, 2, 2)
        d = vertex(mesh, 0, 2, 2)
        edges = [[a, b], [b, c]]
        first = dict(mesh, edges=edges, selectedOnly=True)
        self.assertEqual(set(propose(first)["indices"]), {a, b, c})
        self.assertEqual(len(propose(dict(first, edges=edges + [[d, c]]))["indices"]), 6)
        partial = repair(first)
        self.assertEqual(partial["diagnostics"]["boundaryEdges"], 3)
        self.assertFalse(partial["diagnostics"]["watertight"])
        completed = repair(dict(partial, edges=[[c, d], [a, d]]))
        self.assertTrue(completed["diagnostics"]["watertight"])
        self.assertEqual(completed["diagnostics"]["volume"], 8.)

    def test_closed_wall_caps_both_sides_of_only_the_picked_slanted_opening(self):
        other = pierced_wall()
        other["positions"] = (np.reshape(other["positions"], (-1, 3)) + [5, 0, 0]).ravel().tolist()
        mesh = build(combine(pierced_wall(), other))
        self.assertEqual(mesh["diagnostics"]["volume"], 5.)
        a, b = vertex(mesh, 1, .5, 1), vertex(mesh, 1, 1, 2)
        c, d = vertex(mesh, 3, 1, 2), vertex(mesh, 3, .5, 1)
        payload = dict(mesh, edges=[[c, d], [a, b]])
        proposal = propose(payload)
        self.assertEqual(proposal["kind"], "through")
        self.assertGreater(len(proposal["removedTriangles"]), 0)
        patch = np.reshape(mesh["positions"], (-1, 3))[np.reshape(proposal["indices"], (-1, 3))]
        self.assertTrue(np.all(np.isin(patch[:, :, 0], [1, 3])))
        slope = patch[:, :, 1] - .5 * patch[:, :, 2]
        self.assertEqual(set(np.unique(slope)), {0., .25})
        self.assertTrue(np.all(np.ptp(slope, axis=1) == 0))
        result = repair(payload)
        self.assert_preview_matches(mesh, proposal, result)
        report = result["diagnostics"]
        self.assertEqual(report["volume"], 5.5)
        self.assertEqual(report["components"], 2)
        self.assertTrue(report["watertight"])
        self.assertEqual(report["selfIntersections"], 0)
        self.assertEqual(report["nonManifoldEdges"], 0)
        # Opposite rims of one opening are valid, unlike two unrelated rims.
        e, f = vertex(mesh, 3, 1.25, 2), vertex(mesh, 3, .75, 1)
        self.assertEqual(repair(dict(mesh, edges=[[a, b], [e, f]]))["diagnostics"]["volume"], 5.5)
        g, h = vertex(mesh, 6, .5, 1), vertex(mesh, 6, 1, 2)
        with self.assertRaises(ValueError):
            propose(dict(mesh, edges=[[a, b], [g, h]]))

    def test_two_missing_faces_allow_a_triangle_or_a_quad_then_another_repair(self):
        source = missing_top()
        del source["indices"][6:12]  # The remaining boundary turns down one side.
        source["diagnostics"] = {"warnings": ["Retain this note."], "watertight": True}
        triangle = propose(dict(source, edges=[[6, 7], [5, 6]]))
        self.assertEqual(triangle["kind"], "bridge")
        self.assertEqual(set(triangle["indices"]), {5, 6, 7})
        payload = dict(source, edges=[[4, 7], [5, 6]])
        quad = propose(payload)
        self.assertEqual(quad["kind"], "bridge")
        self.assertEqual(len(quad["indices"]), 6)
        self.assertEqual(set(quad["indices"]), {4, 5, 6, 7})
        extended = propose(dict(source, edges=[[6, 7], [5, 6], [4, 7]]))
        self.assertEqual(set(extended["indices"]), {4, 5, 6, 7})
        first = repair(payload)
        self.assert_preview_matches(source, quad, first)
        self.assertFalse(first["diagnostics"]["watertight"])
        self.assertEqual(first["diagnostics"]["boundaryEdges"], 4)
        self.assertEqual(len(first["diagnostics"]["warnings"]), 2)
        a, b = vertex(first, 0, 0, 0), vertex(first, 0, 0, 2)
        c, d = vertex(first, 2, 0, 0), vertex(first, 2, 0, 2)
        second = repair(dict(first, edges=[[b, a], [c, d]]))
        report = second["diagnostics"]
        self.assertEqual(report["manualRepairs"], 2)
        self.assertTrue(report["watertight"])
        self.assertEqual(report["warnings"], ["Retain this note."])
        self.assertEqual(report["volume"], 8.)

    def test_rejects_bad_selections_existing_faces_and_intersections(self):
        for edges in ([], [[4, 5]], [[4, 5], [5, 4]], [[4, 4], [4, 5]], [[4, 5], [4, 900]],
                      [[False, 1], [4, 5]], [[5, 6], [4, 6]], [[4, 5], [4, 1]], [[4], [4, 5]]):
            with self.subTest(edges=edges), self.assertRaises(ValueError):
                propose(dict(missing_top(), edges=edges))
        with self.assertRaises(ValueError):
            propose(dict(cube(), edges=[[4, 5], [5, 6]]))
        sheet = cube()
        sheet["indices"] = sheet["indices"][:3]
        with self.assertRaises(ValueError):
            propose(dict(sheet, edges=[[0, 1], [1, 2]]))
        obstacle = cube((.4, .4, 1.8), (.8, .8, 2.2))
        with self.assertRaisesRegex(ValueError, "intersect"):
            repair(dict(combine(missing_top(), obstacle), edges=[[4, 5], [5, 6]]))

    def test_vertex_contact_is_not_a_simple_free_boundary(self):
        source = missing_top()
        source["positions"].extend([-1, 0, 2, -1, 1, 2])
        source["indices"].extend([4, 8, 9])
        with self.assertRaisesRegex(ValueError, "branches"):
            propose(dict(source, edges=[[5, 6], [6, 7]]))

    def test_explicit_sheet_connects_solid_edges_and_retains_all_input_faces(self):
        mesh = build(combine(cube(), cube((3, 0, 0), (5, 2, 2))))
        a, b = vertex(mesh, 2, 0, 2), vertex(mesh, 2, 2, 2)
        c, d = vertex(mesh, 3, 2, 2), vertex(mesh, 3, 0, 2)
        edges = [[b, a], [d, c]]
        with self.assertRaisesRegex(ValueError, "No unique opening"):
            propose(dict(mesh, edges=edges))
        payload = dict(mesh, edges=edges, selectedOnly=True)
        proposal = propose(payload)
        self.assertEqual(proposal["kind"], "sheet")
        self.assertEqual(proposal["removedTriangles"], [])
        self.assertEqual(set(proposal["indices"]), {a, b, c, d})
        self.assertEqual(len(proposal["indices"]), 6)
        self.assertEqual(proposal, propose(dict(payload, edges=[[c, d], [a, b]])))
        p, q, r = np.reshape(mesh["positions"], (-1, 3))[np.reshape(proposal["indices"], (-1, 3))].transpose(1, 0, 2)
        self.assertTrue(np.all(np.cross(q - p, r - p)[:, 2] > 0))
        result = repair(payload)
        self.assert_preview_matches(mesh, proposal, result)
        report = result["diagnostics"]
        self.assertEqual(report["nonManifoldEdges"], 2)
        self.assertEqual(report["boundaryEdges"], 2)
        self.assertEqual(report["selfIntersections"], 0)
        self.assertFalse(report["watertight"])
        self.assertTrue(report["warnings"])

    def test_explicit_sheet_matches_winding_of_a_free_edge_next_to_a_solid(self):
        panel = cube()
        panel["indices"] = panel["indices"][6:12]
        mesh = combine(panel, cube((3, 0, 0), (5, 2, 2)))
        payload = dict(mesh, edges=[[5, 6], [12, 15]], selectedOnly=True)
        proposal = propose(payload)
        self.assertEqual(proposal["kind"], "sheet")
        # The existing panel runs 5 -> 6. The sheet must run 6 -> 5.
        patch = np.reshape(proposal["indices"], (-1, 3))
        self.assertTrue(np.any((patch == 6) & (np.roll(patch, -1, axis=1) == 5)))
        result = repair(payload)
        self.assert_preview_matches(mesh, proposal, result)
        self.assertEqual(result["diagnostics"]["nonManifoldEdges"], 1)

    def test_explicit_triangle_on_a_slanted_rim_keeps_the_reveal_faces(self):
        mesh = build(pierced_wall())
        a, b = vertex(mesh, 1, .5, 1), vertex(mesh, 1, 1, 2)
        c, d = vertex(mesh, 3, 1, 2), vertex(mesh, 3, .5, 1)
        for edges, expected in (([[a, b], [c, b]], {a, b, c}),
                                ([[a, b], [c, b], [c, d]], {a, b, c, d}),
                                ([[a, b], [c, b], [c, d], [d, a]], {a, b, c, d})):
            with self.subTest(edges=edges):
                payload = dict(mesh, edges=edges, selectedOnly=True)
                proposal = propose(payload)
                self.assertEqual(proposal["kind"], "sheet")
                self.assertEqual(set(proposal["indices"]), expected)
                self.assertEqual(proposal["removedTriangles"], [])
                result = repair(payload)
                self.assert_preview_matches(mesh, proposal, result)
                self.assertFalse(result["diagnostics"]["watertight"])

    def test_explicit_sheet_rejects_duplicate_overlap_obstacle_and_invalid_chains(self):
        other = cube((3, 0, 0), (5, 2, 2))
        mesh = combine(cube(), other)
        for edges, reason in (([[4, 5], [5, 6]], "occupied"),  # Existing top triangle.
                              ([[5, 6], [6, 7]], "intersect"),  # Overlaps the other diagonal.
                              ([[5, 6], [5, 4], [1, 5]], "unbranched"),
                              ([[5, 6], [12, 8]], "not planar")):
            with self.subTest(edges=edges), self.assertRaisesRegex(ValueError, reason):
                propose(dict(mesh, edges=edges, selectedOnly=True))
        obstacle = cube((2.3, .4, 1.8), (2.6, .8, 2.2))
        with self.assertRaisesRegex(ValueError, "intersect"):
            repair(dict(combine(mesh, obstacle), edges=[[5, 6], [12, 15]], selectedOnly=True))
        distant = cube((50, 0, 0), (52, 2, 2))
        with self.assertRaisesRegex(ValueError, "too far apart"):
            propose(dict(combine(cube(), distant), edges=[[5, 6], [12, 15]], selectedOnly=True))

    def test_manual_repair_retains_double_precision_away_from_patch(self):
        mesh = combine(missing_top(), cube((3.123456789, 0, 0), (4.456789123, 2, 2)))
        payload = dict(mesh, edges=[[4, 5], [5, 6]])
        self.assert_preview_matches(mesh, propose(payload), repair(payload))

    def test_incomplete_reveal_offers_only_the_entire_picked_rim_on_its_original_plane(self):
        mesh = build(pierced_wall())
        vertices = np.reshape(mesh["positions"], (-1, 3))
        faces = np.reshape(mesh["indices"], (-1, 3))
        depth = vertices[:, 1] - .5 * vertices[:, 2]
        # A visibility pass can remove the far wall but leave the reveal.
        mesh["indices"] = faces[~np.all(np.isclose(depth[faces], .25), axis=1)].ravel().tolist()
        a, b = vertex(mesh, 1, .5, 1), vertex(mesh, 1, 1, 2)
        c, d = vertex(mesh, 3, 1, 2), vertex(mesh, 3, .5, 1)
        payload = dict(mesh, edges=[[a, b], [c, d]])
        proposal = propose(payload)
        self.assertEqual(proposal["kind"], "sheet")
        self.assertEqual(proposal["removedTriangles"], [])
        self.assertEqual(set(proposal["indices"]), {a, b, c, d})
        result = repair(payload)
        self.assert_preview_matches(mesh, proposal, result)
        self.assertFalse(result["diagnostics"]["watertight"])

    def test_blind_recess_has_no_second_rim(self):
        backing = cube((0, .25, 0), (4, .5, 3))
        p = np.reshape(backing["positions"], (-1, 3))
        p[:, 1] += .5 * p[:, 2]
        backing["positions"] = p.ravel().tolist()
        mesh = build(combine(pierced_wall(), backing))
        self.assertTrue(mesh["diagnostics"]["watertight"])
        a, b = vertex(mesh, 1, .5, 1), vertex(mesh, 1, 1, 2)
        c, d = vertex(mesh, 3, 1, 2), vertex(mesh, 3, .5, 1)
        with self.assertRaisesRegex(ValueError, "No unique opening"):
            propose(dict(mesh, edges=[[a, b], [c, d]]))


if __name__ == "__main__":
    unittest.main()
