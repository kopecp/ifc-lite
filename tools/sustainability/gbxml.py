# SPDX-License-Identifier: MPL-2.0
"""gbXML 7.03 geometry adapter. Never synthesize unknown physical properties."""
from collections import defaultdict
import json
from lxml import etree as xml


def child(parent, tag, value=None, **attributes):
    target = xml.SubElement(parent, tag, **attributes)
    if value is not None:
        target.text = str(value)
    return target


def loop(parent, points):
    poly = child(parent, "PolyLoop")
    for point in points:
        coord = child(poly, "CartesianPoint")
        for value in point:
            child(coord, "Coordinate", f"{value:.8f}")


def construction(root, key, kind, layers):
    definition = child(root, "Construction", id=key)
    child(definition, "Name", " / ".join(l["name"] for l in layers) or f"{kind} - unspecified")
    for i, layer in enumerate(layers):
        material_id, layer_id = f"M{key}_{i}", f"L{key}_{i}"
        material = child(root, "Material", id=material_id)
        child(material, "Name", layer["name"])
        child(material, "Thickness", layer["thickness"], unit="Meters")
        if layer.get("conductivity") is not None:
            child(material, "Conductivity", layer["conductivity"], unit="WPerMeterK")
        node = child(root, "Layer", id=layer_id)
        child(node, "MaterialId", materialIdRef=material_id)
        child(definition, "LayerId", layerIdRef=layer_id)


def export(name, zones, surfaces):
    root = xml.Element("gbXML", xmlns="http://www.gbxml.org/schema", version="7.03",
                       lengthUnit="Meters", areaUnit="SquareMeters", volumeUnit="CubicMeters",
                       temperatureUnit="C", useSIUnitsForResults="true")
    campus = child(root, "Campus", id="Campus1")
    building = child(campus, "Building", id="Building1", buildingType="Unknown")
    child(building, "Name", name)
    child(building, "Area", sum(z["area"] for z in zones))
    shells = defaultdict(list)
    constructions = {}
    for surface in surfaces:
        kind, sid = surface["kind"], surface["id"]
        stack = surface.get("layers", [])
        signature = json.dumps([kind, stack], sort_keys=True)
        if signature not in constructions:
            key = f"C{len(constructions) + 1}"
            construction(root, key, kind, stack)
            constructions[signature] = key
        node = child(campus, "Surface", id=sid, surfaceType=kind, constructionIdRef=constructions[signature])
        child(node, "Name", str(surface.get("wallId", sid)))
        for pos, ref in enumerate(surface["adjacent"]):
            child(node, "AdjacentSpaceId", spaceIdRef=ref)
            shells[ref].append((sid, surface["points"][::-1] if pos else surface["points"]))
        loop(child(node, "PlanarGeometry"), surface["points"])
        for j, opening in enumerate(surface.get("openings", [])):
            tag = "NonSlidingDoor" if opening["kind"] == "Door" else "FixedWindow"
            aperture = child(node, "Opening", id=f"O{sid}_{j}", openingType=tag)
            loop(child(aperture, "PlanarGeometry"), opening["points"])
    for zone in zones:
        ref = zone["id"]
        zone_id = "Z" + ref
        child(child(root, "Zone", id=zone_id), "Name", zone["name"])
        space = child(building, "Space", id=ref, zoneIdRef=zone_id)
        child(space, "Name", zone["name"])
        child(space, "Area", zone["area"])
        child(space, "Volume", zone["volume"])
        shell = child(child(space, "ShellGeometry", id="Shell" + ref), "ClosedShell")
        for sid, boundary in shells[ref]:
            loop(shell, boundary)
            wall = child(space, "SpaceBoundary", surfaceIdRef=sid)
            loop(child(wall, "PlanarGeometry"), boundary)
    return xml.tostring(root, encoding="utf-8", xml_declaration=True, pretty_print=True).decode()
