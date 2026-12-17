# SPDX-License-Identifier: MPL-2.0
import unittest

from energy import build


def box():
    v = [(x, y, z) for z in [3, 6] for y in [0, 4] for x in [5, 10]]
    quads = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4],
             [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]]
    # Input winding is deliberately inconsistent.
    return {"id": "#202", "name": "Living room",
            "triangles": [[v[a], v[b], v[c]] for a, b, c, _ in quads]
                         + [[v[c], v[d], v[a]] for a, _, c, d in quads]}


class MeshTests(unittest.TestCase):
    def test_solid_with_one_external_window(self):
        space = box()
        space["openings"] = [dict(kind="Window", centre=[7, -.1, 4.5], width=1.6, height=1.3)]
        result = build(dict(name="Mesh", spaceMeshes=[space], tolerance=0))
        surfaces = result["surfaces"]
        self.assertAlmostEqual(result["zones"][0]["volume"], 60)
        self.assertEqual(len(surfaces), 6)
        self.assertEqual(sum(f["kind"] == "SlabOnGrade" for f in surfaces), 1)
        openings = [o for f in surfaces for o in f["openings"]]
        self.assertEqual(len(openings), 1)
        self.assertTrue(all(y == 0 for x, y, z in openings[0]["points"]))

    def test_open_room_is_not_a_thermal_zone(self):
        space = box()
        space["triangles"].pop()
        with self.assertRaisesRegex(ValueError, "mesh is open"):
            build(dict(name="Mesh", spaceMeshes=[space], tolerance=0))

    def test_floor_level_door_keeps_nominal_dimensions(self):
        space = box()
        space["openings"] = [dict(kind="Door", centre=[7, -.1, 4], width=.9, height=2)]
        result = build(dict(name="Mesh", spaceMeshes=[space], tolerance=0))
        opening, = [o for f in result["surfaces"] for o in f["openings"]]
        self.assertEqual(opening["kind"], "Door")
        z = [p[2] for p in opening["points"]]
        self.assertAlmostEqual(max(z) - min(z), 2)
        self.assertLess(abs(min(z) - 3), .001)
        self.assertTrue(any("thresholds" in row for row in result["diagnostics"]))
