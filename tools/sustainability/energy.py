# SPDX-License-Identifier: MPL-2.0
"""One validated topology for preview, gbXML, and Honeybee. Coordinates in metres."""
import math
from honeybee.model import Model
from honeybee.shade import Shade
from ladybug_geometry.geometry3d import Face3D, Point3D
from topologicpy.Cell import Cell
from topologicpy.Face import Face
from topologicpy.Vertex import Vertex
from topologicpy.Wire import Wire

from axes import EPS, align_storey_faces, from_axes, number
from brep_spaces import from_meshes
from gbxml import export


def topology_volume(room):
    """Build a real OCCT solid per zone and cross-check Honeybee's volume.
    Localize the topology operation before passing large site coordinates to OCCT.
    """
    base = room.min

    def wire(points):
        vertices = [Vertex.ByCoordinates(p.x - base.x, p.y - base.y, p.z - base.z) for p in points]
        return Wire.ByVertices(vertices, close=True, silent=True)

    def convert(geometry):
        return Face.ByWires(wire(geometry.boundary), [wire(h) for h in geometry.holes or []], silent=True)

    faces = [convert(face.geometry) for face in room.faces]
    # Sew split faces at the same tolerance used to intersect them in Honeybee.
    cell = Cell.ByFaces(faces, tolerance=EPS, silent=True) if all(faces) else None
    if not cell:
        raise ValueError(f"{room.display_name}: TopologicPy could not close this room. Check boundaries and wall ends.")
    volume = Cell.Volume(cell)
    if volume is None or volume <= 0 or not math.isclose(volume, room.volume, rel_tol=0.001, abs_tol=0.001):
        raise ValueError(f"{room.display_name}: inconsistent room volume. Check overlapping walls.")
    return volume


def kind(face, shared):
    if face.type.name == "AirBoundary":
        return "Air"
    ground = face.boundary_condition.name == "Ground"
    if abs(face.normal.z) < 0.5:
        return "InteriorWall" if shared else ("UndergroundWall" if ground else "ExteriorWall")
    if shared:
        return "InteriorFloor"
    if face.normal.z > 0:
        return "Roof"
    return "SlabOnGrade" if ground else "ExposedFloor"


def points(geometry):
    # Face3D.vertices includes cut edges for inner rings.
    return [[round(v, 8) for v in point.to_array()] for point in geometry.vertices]


def summarize(model, report):
    zones, surfaces, seen = [], [], set()
    ids = {room.identifier: f"Space{i + 1}" for i, room in enumerate(model.rooms)}
    for room in model.rooms:
        zone = ids[room.identifier]
        zones.append(dict(id=zone, name=room.display_name, volume=topology_volume(room),
                          area=room.floor_area))
        for face in room.faces:
            if face.identifier in seen:
                continue
            bc = face.boundary_condition
            shared = bc.name == "Surface"
            adjacent = [zone]
            if shared:
                other_face, other_room = bc.boundary_condition_objects
                seen.add(other_face)
                adjacent.append(ids[other_room])
            openings = [dict(kind=tag, points=points(o.geometry))
                        for tag, items in [("Window", face.apertures), ("Door", face.doors)] for o in items]
            surface = dict(id=f"Surface{len(surfaces) + 1}", kind=kind(face, shared),
                           points=points(face.geometry), adjacent=adjacent, openings=openings)
            data = face.user_data or {}
            for key in ("wallId", "layers"):
                if key in data:
                    surface[key] = data[key]
            if face.geometry.has_holes:
                report.append(f"{room.display_name}: surface includes a cut to an inner loop. Check the imported shape.")
            surfaces.append(surface)
    for shade in model.shades:
        surfaces.append(dict(id=f"Surface{len(surfaces) + 1}", kind="Shade", adjacent=[],
                             points=points(shade.geometry)))
    for mesh in model.shade_meshes:
        for boundary in mesh.geometry.face_vertices:
            surfaces.append(dict(id=f"Surface{len(surfaces) + 1}", kind="Shade", adjacent=[],
                                 points=points(Face3D(boundary))))
    count = sum(len(s["adjacent"]) == 2 for s in surfaces)
    report.insert(0, f"TopologicPy verified {len(zones)} solid volumes. Honeybee matched {count} shared boundaries.")
    if count == 0 and len(zones) > 1:
        report.append("No coincident room boundaries. Check gaps between IfcSpace solids or try wall axes.")
    return zones, surfaces


def build(source):
    report = []
    tolerance = number(source["tolerance"], 0, 1)
    if source.get("hbjson") is not None:
        raw = source["hbjson"]
        if not 0 < len(raw.get("rooms", [])) <= 1000 or raw.get("units", "Meters") != "Meters":
            raise ValueError("Select an IFC with 1–1000 closed spaces in the metric export.")
        if sum(len(r["faces"]) for r in raw["rooms"]) > 15000:
            raise ValueError("More than 15000 room boundaries. Reduce the analytical scope.")
        model = Model.from_dict(raw)
        report.append("Using IFC space geometry. Only coincident boundaries can be shared. Check constructions in the receiving tool.")
    else:
        rooms = (from_meshes(source["spaceMeshes"], report) if source.get("spaceMeshes") is not None
                 else from_axes(source["storeys"], tolerance, report))
        model = Model("IfcLite", rooms, tolerance=EPS)
        model.display_name = str(source["name"])[:160]
    shades = source.get("shades", [])
    if len(shades) + len(model.shades) + sum(len(m.geometry.faces) for m in model.shade_meshes) > 2500:
        raise ValueError("At most 2500 shading faces are supported.")
    for i, shade in enumerate(shades):
        geometry = Face3D(tuple(Point3D(*(number(v) for v in p)) for p in shade))
        if geometry.area > EPS ** 2:
            model.add_shade(Shade(f"IFCShade{i}", geometry, is_detached=True))
    model.check_rooms_solid()
    model.check_room_volume_collisions()
    model.solve_adjacency(intersect=True, overwrite=True, remove_mismatched_sub_faces=False, tolerance=EPS)
    if source.get("hbjson") is None and source.get("spaceMeshes") is None:
        align_storey_faces(model, report)
    model.check_all()
    zones, surfaces = summarize(model, report)
    if len(report) > 100:
        report = report[:100] + [f"{len(report) - 100} more notices omitted."]
    report.append("Geometry only. Verify ground level, glazing, materials and thermal settings before simulation.")
    return dict(zones=zones, surfaces=surfaces, diagnostics=report, hbjson=model.to_dict(),
                gbxml=export(str(source["name"])[:160], zones, surfaces))
