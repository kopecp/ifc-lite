# SPDX-License-Identifier: MPL-2.0
"""Use the viewer's IFC space triangles when no swept room profiles exist."""
from honeybee.room import Room
from ladybug_geometry.geometry3d import Face3D, Point3D, Polyface3D

from axes import EPS, add_opening, number


def solid(space):
    name = str(space["name"])[:120]
    triangles = space["triangles"]
    # Polyface3D checks near-coincident vertices and outward normals pairwise.
    if not 4 <= len(triangles) <= 1000:
        raise ValueError(f"{name}: use a room with 4–1000 boundary triangles.")
    faces = []
    for triangle in triangles:
        if len(triangle) != 3 or any(len(v) != 3 for v in triangle):
            raise ValueError(f"{name}: expected three XYZ vertices.")
        geometry = Face3D(tuple(Point3D(*(number(v) for v in p)) for p in triangle))
        if geometry.area > EPS ** 2:
            faces.append(geometry)
    if len(faces) < 4:
        raise ValueError(f"{name}: no valid space boundary.")
    polyface = Polyface3D.from_faces(faces, EPS)
    if not polyface.is_solid:
        polyface = polyface.merge_overlapping_edges(EPS)
    if not polyface.is_solid:
        raise ValueError(f"{name}: the IFC space mesh is open. Repair the space or use wall axes.")
    return polyface


def bind_opening(room, opening, label, report):
    """Only try the explicit IfcRelSpaceBoundary owner and vertical walls.
    The centre comes from the IFC product bounds. Project to the nearest
    valid host, keeping the declared overall width and height in metres.
    """
    centre = Point3D(*(number(v) for v in opening["centre"]))
    walls = [f for f in room.faces if f.type.name == "Wall" and abs(f.normal.z) < EPS]
    walls.sort(key=lambda f: f.geometry.plane.distance_to_point(centre))
    for face in walls:
        if add_opening(face, opening, label, report):
            return True
    return False


def from_meshes(spaces, report):
    if not 0 < len(spaces) <= 1000 or sum(len(s["triangles"]) for s in spaces) > 40000:
        raise ValueError("Select 1–1000 spaces and at most 40000 triangles per preview.")
    if sum(len(s.get("openings", [])) for s in spaces) > 5000:
        raise ValueError("Too many space openings. Use at most 5000.")
    solids = [solid(s) for s in spaces]
    ground = min(shape.min.z for shape in solids)
    rooms, linked, omitted = [], 0, []
    for i, (space, shape) in enumerate(zip(spaces, solids)):
        room = Room.from_polyface3d(f"MeshSpace{i}", shape, ground_depth=ground + EPS)
        room.display_name = str(space["name"])[:120]
        room.user_data = {"sourceSpace": str(space["id"])[:160]}
        room.merge_coplanar_faces(tolerance=EPS)
        for j, opening in enumerate(space.get("openings", [])):
            if bind_opening(room, opening, f"MeshSpace{i}_O{j}", report):
                linked += 1
            else:
                omitted.append(str(opening.get("id", f"MeshSpace{i}_O{j}"))[:80])
        rooms.append(room)
    report.append(f"Reconstructed {len(rooms)} closed IfcSpace meshes. "
                  f"The lowest space floor ({ground:g} m) is treated as ground.")
    report.append(f"Placed {linked} external openings from IfcRelSpaceBoundary and product bounds. "
                  "Check their positions.")
    if omitted:
        report.append(f"{len(omitted)} linked openings did not fit a vertical wall, including "
                      + ", ".join(omitted[:10]) + ".")
    return rooms
