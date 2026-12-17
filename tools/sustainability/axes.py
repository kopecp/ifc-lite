# SPDX-License-Identifier: MPL-2.0
"""Build storey prisms from noded wall centrelines, retaining host metadata."""
import math
from itertools import combinations
from shapely import LinearRing, LineString, Point, STRtree, union_all
from shapely.ops import polygonize_full
from shapely.geometry.polygon import orient
from honeybee.aperture import Aperture
from honeybee.door import Door
from honeybee.room import Room
from ladybug_geometry.geometry3d import Face3D, Point3D, Polyface3D

EPS = 0.001


def number(value, lower=-1e8, upper=1e8):
    if not isinstance(value, (int, float)) or not math.isfinite(value) or not lower <= value <= upper:
        raise ValueError(f"Expected a finite measurement between {lower} and {upper}.")
    return value


def line(wall):
    points = [[number(x) for x in wall[key]] for key in ("a", "b")]
    if any(len(p) != 2 for p in points) or math.dist(*points) < EPS:
        raise ValueError("Invalid wall axis. Check short segments.")
    return LineString(points)


def extend(lines, tolerance, report):
    # Extend along the original axis only. This avoids welding adjacent parallel
    # finishes, and captures two short axes meeting just outside both endpoints.
    if tolerance == 0:
        return lines
    stretched = []
    for segment in lines:
        a, b = segment.coords
        d = [(v - u) * tolerance / segment.length for u, v in zip(a, b)]
        stretched.append(LineString([[a[i] - d[i] for i in range(2)], [b[i] + d[i] for i in range(2)]]))
    tree = STRtree(stretched)
    resolved, changed, work = [], 0, 0
    for i, current in enumerate(stretched):
        ends = list(lines[i].coords)
        distances = [tolerance + EPS, tolerance + EPS]
        for j in tree.query(current):
            work += 1
            if work > 150000:
                raise ValueError("Too many overlapping wall axes. Isolate a smaller area.")
            if i == j:
                continue
            other = stretched[j]
            hit = current.intersection(other)
            if hit.is_empty:
                continue
            if hit.geom_type == "Point":
                targets = [hit]
            elif hit.geom_type == "LineString":
                # Close collinear end gaps by landing on an existing endpoint.
                targets = [Point(p) for p in lines[j].coords]
            else:
                continue
            for point in targets:
                position = current.project(point) - tolerance
                end = 0 if position < -EPS / 2 else 1 if position > lines[i].length + EPS / 2 else None
                if end is None:
                    continue
                distance = math.dist(lines[i].coords[end], point.coords[0])
                if distance < distances[end]:
                    ends[end] = point.coords[0]
                    distances[end] = distance
        changed += sum(distance <= tolerance + EPS / 2 for distance in distances)
        resolved.append(LineString(ends))
    if changed:
        report.append(f"Extended {changed} wall ends within {tolerance:g} m to close junctions.")
    return resolved


def add_opening(face, spec, label, report):
    cx, cy, cz = (number(v) for v in spec["centre"])
    half_width = number(spec["width"], 0.01, 1000) / 2
    half_height = number(spec["height"], 0.01, 1000) / 2
    n = face.normal
    x, y = -n.y, n.x
    # Place the sub-face on the centre plane, independent of finish thickness.
    offset = (cx - face.center.x) * n.x + (cy - face.center.y) * n.y
    if abs(offset) > 1:
        return False
    cx, cy = cx - offset * n.x, cy - offset * n.y
    if cz - half_height < face.min.z - EPS or cz + half_height > face.max.z + EPS:
        return False
    # Honeybee rejects a door whose lower edge exactly coincides with the
    # floor. Move only flush doors by a tenth of the model tolerance, keeping
    # both overall dimensions and the actual IFC element unchanged.
    flush = spec["kind"] == "Door" and abs(cz - half_height - face.min.z) < EPS
    if flush:
        cz = face.min.z + half_height + EPS / 10
    points = [Point3D(cx + i * half_width * x, cy + i * half_width * y, cz + j * half_height)
              for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
    geometry = Face3D(points)
    if not face.geometry.is_sub_face(geometry, EPS, 0.01):
        return False
    if spec["kind"] == "Door":
        face.add_door(Door(label, geometry))
        notice = "Floor-level door thresholds are set 0.1 mm inside the wall for Honeybee validation."
        if flush and notice not in report:
            report.append(notice)
    else:
        face.add_aperture(Aperture(label, geometry))
    return True


def bind_walls(room, tree, axes, walls, attached, report):
    for face in room.faces:
        if face.type.name != "Wall":
            continue
        mid = Point(face.center.x, face.center.y)
        match = tree.query(mid, predicate="dwithin", distance=EPS * 2)
        candidates = [i for i in match if all(axes[i].distance(Point(p.x, p.y)) < EPS * 2
                                              for p in face.geometry.boundary)]
        if len(candidates) != 1:
            report.append(f"{room.display_name}: ambiguous wall, omitted layer and opening links.")
            continue
        index = int(candidates[0])
        wall = walls[index]
        data = {"wallId": str(wall["id"])[:160]}
        if "layers" in wall:
            layers = wall["layers"]
            if len(layers) > 64:
                raise ValueError("Too many layers.")
            for layer in layers:
                number(layer["thickness"], 0.00001, 20)
                if layer.get("conductivity") is not None:
                    number(layer["conductivity"], 0.00001, 10000)
            # IFC positive AXIS2 goes left of the wall direction. Order the
            # stack outside-to-inside relative to this room's outward normal.
            a, b = axes[index].coords
            sense = (b[0] - a[0]) * face.normal.y - (b[1] - a[1]) * face.normal.x
            data["layers"] = list(reversed(layers)) if sense > 0 else layers
        face.user_data = data
        for k, spec in enumerate(wall.get("openings", [])):
            if add_opening(face, spec, f"{face.identifier}_O{k}", report):
                attached.add((index, k))


def from_axes(storeys, tolerance, report):
    if not storeys or len(storeys) > 250 or sum(len(s["walls"]) for s in storeys) > 5000:
        raise ValueError("Select 1–250 storeys with at most 5000 walls.")
    rooms = []
    ground = min(number(storey["elevation"]) for storey in storeys)
    report.append(f"Rooms follow wall axes. Lowest selected level ({ground:g} m) is treated as ground.")
    for storey in storeys:
        z = number(storey["elevation"])
        height = number(storey["height"], 0.01, 1000)
        name = str(storey["name"])[:120]
        walls = storey["walls"]
        axes = extend([line(w) for w in walls], tolerance, report)
        if not axes:
            report.append(f"{name}: no wall axes.")
            continue
        if any(abs(w.get("height", height) - height) > 0.01 for w in walls):
            report.append(f"{name}: variable wall heights approximated with {height:g} m storey height.")
        network = union_all(axes, grid_size=EPS)
        cells, cuts, dangles, invalid = polygonize_full(network.geoms if hasattr(network, "geoms") else [network])
        leftover = cuts.length + dangles.length + invalid.length
        if leftover > EPS:
            report.append(f"{name}: {leftover:.2f} m of open or invalid axes excluded. Check wall ends.")
        tree = STRtree(axes)
        attached = set()
        total_openings = sum(len(w.get("openings", [])) for w in walls)
        if total_openings > 10000:
            raise ValueError("Too many openings on one storey.")
        for i, cell in enumerate(cells.geoms):
            if cell.area < 0.05:
                report.append(f"{name}: skipped a sliver under 0.05 m².")
                continue
            polygon = orient(cell)
            def vertices(ring):
                return tuple(Point3D(x, y, z) for x, y in ring.coords[:-1])
            shape = Face3D(vertices(polygon.exterior), holes=[vertices(r) for r in polygon.interiors] or None)
            polyface = Polyface3D.from_offset_face(shape, height)
            room = Room.from_polyface3d(f"Room{len(rooms) + 1}", polyface, ground_depth=ground + EPS)
            room.display_name = f"{name} · {i + 1}"
            bind_walls(room, tree, axes, walls, attached, report)
            rooms.append(room)
            if len(rooms) > 1000:
                raise ValueError("More than 1000 rooms. Choose fewer storeys.")
        if len(attached) != total_openings:
            report.append(f"{name}: {total_openings - len(attached)} openings did not fit any host face.")
    if not rooms:
        raise ValueError("No closed rooms found. Connect the wall axes, check the selected level or adjust the gap tolerance.")
    return rooms


def _shared_floor(first, second):
    """Return one outline for two opposite, effectively coincident storey faces."""
    if {first.type.name, second.type.name} != {"Floor", "RoofCeiling"}:
        return None
    if any(f.has_sub_faces or f.geometry.has_holes for f in (first, second)):
        return None
    if max(first.max.z, second.max.z) - min(first.min.z, second.min.z) > 1e-8:
        return None

    # Honeybee can remove different nearly collinear points when walking the
    # same ring in reverse. Use the simpler outline for both sides of the slab.
    a, b = (f.geometry.remove_colinear_vertices(EPS) for f in (first, second))
    if len(a) == len(b):
        return None
    common = a if len(a) < len(b) else b.flip()
    # Check entire edges in both directions, including after simplification.
    # The wall-end extension distance has no bearing on this 1 mm limit.
    rings = [LinearRing([(p.x, p.y) for p in g.boundary])
             for g in (first.geometry, second.geometry, common)]
    for left, right in combinations(rings, 2):
        if not (left.buffer(EPS + 1e-9).covers(right) and right.buffer(EPS + 1e-9).covers(left)):
            return None
    return common


def align_storey_faces(model, report):
    """Repair only mismatched horizontal pairs created by wall-axis extrusion."""
    issues = model.check_matching_adjacent_areas(raise_exception=False, detailed=True)
    if not issues:
        return
    faces = {f.identifier: f for f in model.faces}
    replacements = {}
    for issue in issues:
        if issue["element_type"] != "Face":
            continue
        first, second = (faces[key] for key in issue["element_id"])
        common = _shared_floor(first, second)
        if common is not None:
            replacements[first.identifier] = common
            replacements[second.identifier] = common.flip()
    if not replacements:
        return

    # Face geometry is read-only. Rebuild only affected rooms to refresh their
    # solids without cleaning unrelated faces, openings or host metadata.
    rooms = list(model.rooms)
    for i, room in enumerate(rooms):
        if any(f.identifier in replacements for f in room.faces):
            data = room.to_dict()
            for face in data["faces"]:
                if face["identifier"] in replacements:
                    face["geometry"] = replacements[face["identifier"]].to_dict()
            rooms[i] = Room.from_dict(data, EPS)
    model.rooms = rooms
    count = len(replacements) // 2
    report.insert(0, f"Aligned {count} shared floor outline{'s' if count > 1 else ''} within 1 mm.")
