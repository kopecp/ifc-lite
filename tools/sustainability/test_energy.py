# SPDX-License-Identifier: MPL-2.0
import os
import unittest
from lxml import etree
from energy import build
from honeybee.model import Model


def floor(z=0):
    edges = [((0, 0), (8, 0)), ((8, 0), (8, 3)), ((8, 3), (0, 3)),
             ((0, 3), (0, 0)), ((4, 0.05), (4, 3))]
    walls = [dict(id=str(i), a=a, b=b, height=3) for i, (a, b) in enumerate(edges)]
    walls[0]["openings"] = [dict(kind="Window", centre=[2, 0, z + 1.5], width=1.2, height=1.1)]
    walls[0]["layers"] = [dict(name="Brick & render", thickness=0.2, conductivity=0.72),
                          dict(name="EPS", thickness=0.12)]
    return dict(name=f"Storey {z}", elevation=z, height=3, walls=walls)


class AnalyticalTests(unittest.TestCase):
    def test_adjacent_rooms_on_two_floors(self):
        source = dict(name="Plan <A>", storeys=[floor(), floor(3)], tolerance=0.1,
                      shades=[[[0, -1, 0], [1, -1, 0], [0, -1, 3]]])
        result = build(source)
        self.assertEqual([z["volume"] for z in result["zones"]], [36] * 4)
        self.assertEqual(len(result["surfaces"]), 21)
        self.assertEqual(sum(s["kind"] == "InteriorFloor" for s in result["surfaces"]), 2)
        self.assertEqual(sum(s["kind"] == "InteriorWall" for s in result["surfaces"]), 2)
        self.assertEqual(sum(s["kind"] == "SlabOnGrade" for s in result["surfaces"]), 2)
        model = Model.from_dict(result["hbjson"])
        model.check_all()
        self.assertEqual(len(model.apertures), 2)
        self.assertEqual(len(model.shades), 1)
        doc = etree.fromstring(result["gbxml"].encode())
        ns = {"g": "http://www.gbxml.org/schema"}
        self.assertEqual(len(doc.xpath("//g:Space", namespaces=ns)), 4)
        self.assertEqual(len(doc.xpath("//g:Surface[count(g:AdjacentSpaceId)=2]", namespaces=ns)), 4)
        self.assertEqual(len(doc.xpath("//g:Opening", namespaces=ns)), 2)
        self.assertEqual(doc.find(".//g:Conductivity", ns).text, "0.72")
        self.assertEqual(doc.find(".//g:Building/g:Name", ns).text, source["name"])
        if schema := os.getenv("GBXML_XSD"):
            etree.XMLSchema(etree.parse(schema)).assertValid(doc)

    def test_space_roundtrip_and_gap_diagnostics(self):
        result = build(dict(name="open", storeys=[floor()], tolerance=0))
        self.assertEqual(len(result["zones"]), 1)
        self.assertTrue(any("open or invalid" in notice for notice in result["diagnostics"]))
        restored = build(dict(name="IFC spaces", storeys=[], hbjson=result["hbjson"], tolerance=0))
        self.assertEqual(restored["zones"][0]["volume"], 72)

    def test_open_floor_rejected(self):
        broken = floor()
        broken["walls"] = broken["walls"][:3]
        with self.assertRaisesRegex(ValueError, "No closed rooms"):
            build(dict(name="broken", storeys=[broken], tolerance=0.1))


if __name__ == "__main__":
    unittest.main()
