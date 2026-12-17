# SPDX-License-Identifier: MPL-2.0
"""Local, user-selected repairs on the current CFD preview, in its own coordinates."""
import numpy as np
from shapely import Polygon
from cfd import VALIDATION_WARNING, checked, validated
from cfd_exterior import intersections
from cfd_patches import PLANE_ERROR, frame, triangulate
from cfd_source import Budget


def next_edge(edge):
    return edge - 2 if edge % 3 == 2 else edge + 1


class Surface:
    """A directed edge is 3 * triangle + local edge, facing along the winding."""

    def __init__(self, vertices, faces):
        self.budget = Budget()
        self.vertices = vertices
        self.faces = faces
        self.edges = faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
        a, b = np.sort(self.edges, axis=1).T
        keys = a * len(vertices) + b
        self.order = np.argsort(keys)
        self.keys = keys[self.order]
        self.normals = {}

    def incident(self, a, b):
        key = min(a, b) * len(self.vertices) + max(a, b)
        lo, hi = np.searchsorted(self.keys, [key, key + 1])
        return self.order[lo:hi]

    def twin(self, edge):
        a, b = self.edges[edge]
        pair = self.incident(a, b)
        if len(pair) == 1:
            return None
        if len(pair) == 2:
            other = int(pair[1] if pair[0] == edge else pair[0])
            if self.edges[other, 0] == b:
                return other
        raise ValueError("The chosen rim has a non-manifold or inconsistently oriented edge.")

    def normal(self, face):
        if face not in self.normals:
            a, b, c = self.vertices[self.faces[face]]
            vector = np.cross(b - a, c - a)
            size = np.linalg.norm(vector)
            if not size:
                raise ValueError("A degenerate face touches the selected rim.")
            self.normals[face] = vector / size
        return self.normals[face]

    def loop(self, start, planar, *, wrapped=False):
        """Follow one free rim, or the boundary of the incident planar panel."""
        origin = self.vertices[self.edges[start, 0]]
        normal = self.normal(start // 3)
        edge, ring, seen = start, [], set()
        while edge not in seen and len(ring) <= 4096 and len(seen) < 65536:
            self.budget.check()
            seen.add(edge)
            other = self.twin(edge)
            if other is None and wrapped:
                return None
            cross = other is not None
            if cross and planar:
                dot = self.normal(other // 3) @ normal
                # On a wrapped mesh fit the plane to the completed contour.
                # Adjacent facets may be tilted relative to that plane.
                cross = dot > .9 if wrapped else (dot > .9999 and
                    abs((self.vertices[self.edges[next_edge(other), 1]] - origin) @ normal) <= PLANE_ERROR)
            if cross:
                # Turn around the current vertex through this incident triangle.
                edge = next_edge(other)
            else:
                ring.append(edge)
                edge = next_edge(edge)
        if edge != start or not 3 <= len(ring) <= 4096 or ring[0] != start:
            return None
        ids = self.edges[ring, 0]
        if len(np.unique(ids)) != len(ids):
            return None
        if planar and not wrapped:
            offsets = self.vertices[ids] - origin
            area = np.cross(offsets, np.roll(offsets, -1, axis=0)).sum(axis=0)
            # A panel's inner contour winds opposite to its outward normal.
            if area @ normal >= 0 or np.max(np.abs(offsets @ normal)) > PLANE_ERROR:
                return None
        return ring

    def through(self, front):
        """Trace the reveal strip to a single opposite inner rim.

        A cap alone would give the front rim three incident faces. Remove
        only the connecting strip, and only if its other boundary matches
        one complete inner contour of a second panel.
        """
        normal = self.normal(front[0] // 3)
        rim = self.vertices[self.edges[front, 0]]
        size = np.linalg.norm(np.ptp(rim, axis=0))
        origin = rim.mean(axis=0)
        pending = [self.twin(front[0])]
        borders, removed, back = set(front), set(), set()
        while pending:
            self.budget.check()
            edge = pending.pop()
            if edge is None or len(removed) > 32768:
                return None
            face = edge // 3
            if edge in borders:
                borders.remove(edge)
                continue
            if face in removed:
                continue
            # Do not keep walking into the rest of the building when the
            # putative opening fans out into a room or a branched passage.
            points = self.vertices[self.faces[face]] - origin
            if np.max(points @ normal) > PLANE_ERROR or np.max(np.abs(points)) > max(1., 2 * size):
                return None
            dot = self.normal(face) @ normal
            if dot < -.98:
                back.add(edge)
            elif dot > .98:
                return None
            else:
                removed.add(face)
                pending.extend(self.twin(3 * face + i) for i in range(3))
        if borders or not back or not removed:
            return None
        second = self.loop(min(back), planar=True)
        if not second or set(second) != back:
            return None
        ids = self.edges[second, 0]
        if np.max((self.vertices[ids] - origin) @ normal) >= 0:
            return None
        # A connected triangulated strip with two boundary loops has
        # Euler characteristic zero. A handle inside it is not a reveal.
        strip = sorted(removed)
        if 2 * len(np.unique(self.faces[strip])) != len(strip) + len(front) + len(second):
            return None
        return second, strip


def cap(vertices, ids, tolerance=PLANE_ERROR):
    """Triangulate with the opposite winding to the existing directed rim."""
    xy = frame(vertices[ids], tolerance)
    if xy is None:
        raise ValueError("Selected edges are not planar. Choose a smaller patch.")
    shape = Polygon(xy)
    if not shape.is_valid or shape.area <= 0:
        raise ValueError("The chosen boundary crosses itself or has no area.")
    local = triangulate(shape, dict(zip(map(tuple, xy), range(len(ids)))))
    if len(local) != len(ids) - 2:
        raise ValueError("Cannot triangulate this rim without moving its vertices.")
    a, b, c = xy[local].transpose(1, 0, 2)
    u, v = b - a, c - a
    sign = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
    if np.any(sign == 0):
        raise ValueError("The selected rim produces a zero-area triangle.")
    faces = np.asarray(ids)[local]
    flip = (sign > 0) == shape.exterior.is_ccw
    faces[flip] = faces[flip, ::-1]
    return faces


def bridge(surface, selected):
    """Join one or two oriented boundary chains. Winding fixes both connectors."""
    pairs = surface.edges[selected]
    links = dict(pairs)
    ends = set(links.values())
    starts = sorted(set(links) - ends)
    if len(links) != len(pairs) or len(ends) != len(pairs) or len(starts) not in (1, 2):
        raise ValueError("Select one or two unbranched chains along the missing surface.")
    ids = []
    for current in starts:
        ids.append(current)
        while current in links:
            current = links.pop(current)
            ids.append(current)
    if links:
        raise ValueError("The selection includes an unrelated closed loop.")
    if len(starts) == 2:
        lengths = np.linalg.norm(surface.vertices[pairs[:, 0]] - surface.vertices[pairs[:, 1]], axis=1)
        if np.linalg.norm(np.ptp(surface.vertices[ids], axis=0)) > 8 * lengths.sum():
            raise ValueError("The selected edges are too far apart. Select more of the rim.")
    return cap(surface.vertices, ids)


def choose(surface, edges, selected_only, diagnostics):
    selected = []
    free = []
    for a, b in sorted(edges):
        incident = surface.incident(a, b)
        if len(incident) not in (1, 2):
            raise ValueError("Choose existing boundary or feature edges.")
        selected.append(int(incident[0]))
        free.append(len(incident) == 1)
    start = selected[0]
    if selected_only and not all(free):
        raise ValueError("A partial patch needs open edges. Use the complete rim for a solid wall.")
    if all(free):
        loop = surface.loop(start, planar=False)
        if loop and (not selected_only or len(loop) == len(selected)) and set(selected).issubset(loop):
            ids = surface.edges[loop, 0]
            if frame(surface.vertices[ids]) is not None:
                return "boundary", cap(surface.vertices, ids), []
        return "bridge", bridge(surface, selected), []
    if not any(free):
        candidates = []
        for seed in (start, surface.twin(start)):
            front = surface.loop(seed, planar=True)
            strip = surface.through(front) if front else None
            if strip is None:
                continue
            back, removed = strip
            rims = {tuple(sorted(surface.edges[edge])) for edge in front + back}
            if edges.issubset(rims):
                patch = np.vstack([cap(surface.vertices, surface.edges[ring, 0]) for ring in (front, back)])
                candidates.append((patch, removed))
        if len(candidates) == 1:
            return "through", *candidates[0]
        if diagnostics.get("extraction") == "alpha-wrap" and not candidates:
            from cfd_wrapped import wrapped_patch
            match = wrapped_patch(surface, edges, cap, diagnostics.get("wrapOffset", 0))
            if match is not None:
                return "through", *match
    raise ValueError("No unique opening matches those edges. Select edges along the same rim.")


def verify(surface, patch, removed, edges):
    vertices, faces = surface.vertices, surface.faces
    bounds = vertices[patch.ravel()]
    picked = vertices[np.asarray(sorted(edges)).ravel()]
    if np.linalg.norm(np.ptp(bounds, axis=0)) > 16 * np.linalg.norm(np.ptp(picked, axis=0)):
        raise ValueError("The opening extends far beyond the selection. Pick edges farther apart on its rim.")
    if not removed:
        distinct = np.diff(surface.keys) != 0
        free = surface.order[np.r_[True, distinct] & np.r_[distinct, True]]
        degrees = np.bincount(surface.edges[free].ravel(), minlength=len(vertices))
        if np.any(degrees[patch] != 2):
            raise ValueError("The selected rim branches at a vertex. Choose a simple boundary.")
    # CGAL can overlook a duplicate triangle sharing all three vertices.
    # Also disallow existing diagonals and third incident faces.
    deleted = set(removed)
    for face in patch:
        for a, b, c in zip(face, np.roll(face, -1), np.roll(face, -2)):
            used = surface.incident(a, b)
            if len(used) > 2:
                raise ValueError("A proposed connector is non-manifold.")
            for other in used:
                if other // 3 in deleted:
                    continue
                if surface.edges[other, 0] == a or c in faces[other // 3]:
                    raise ValueError("A proposed connector or face is already occupied.")
    # Bound exact intersection testing to faces whose boxes touch this
    # patch. Unrelated defects elsewhere must not prohibit a local repair.
    near = np.ones(len(faces), dtype=bool)
    near[removed] = False
    for axis in range(3):
        coords = vertices[:, axis][faces]
        near &= (coords.min(axis=1) <= bounds[:, axis].max()) & (coords.max(axis=1) >= bounds[:, axis].min())
    local = faces[near]
    if len(local) > 100000:
        raise ValueError("Too many faces near the selected repair. Select a smaller area.")
    a, b, c = vertices[local].transpose(1, 0, 2)
    if np.any(np.all(np.cross(b - a, c - a) == 0, axis=1)):
        raise ValueError("A degenerate face overlaps the patch bounds.")
    ids, remap = np.unique(np.vstack([local, patch]), return_inverse=True)
    bad = intersections(vertices[ids], remap.reshape(-1, 3))
    if np.any(bad >= len(local)):
        raise ValueError("The proposed patch intersects the existing surface.")
    surface.budget.check()


def plan(payload):
    vertices, faces, _, origin, _, _ = validated(payload)
    if (np.ndim(payload["positions"]) != 1 or np.ndim(payload["indices"]) != 1
            or len(faces) > 1_000_000 or len(vertices) > 3_000_000):
        raise ValueError("Expected a flat preview mesh of at most one million triangles.")
    raw = payload.get("edges")
    if not isinstance(raw, list) or not 2 <= len(raw) <= 256:
        raise ValueError("Select between 2 and 256 edges.")
    edges = set()
    for pair in raw:
        if (not isinstance(pair, list) or len(pair) != 2 or pair[0] == pair[1] or
                not all(type(v) is int and 0 <= v < len(vertices) for v in pair)):
            raise ValueError("Invalid selected edge.")
        edges.add(tuple(sorted(pair)))
    if len(edges) != len(raw):
        raise ValueError("Select distinct edges.")
    surface = Surface(vertices.astype(np.float32).astype(np.float64), faces.astype(np.int64, copy=False))
    selected_only = payload.get("selectedOnly", False)
    if type(selected_only) is not bool:
        raise ValueError("selectedOnly must be boolean.")
    previous = payload.get("diagnostics", {})
    if not isinstance(previous, dict):
        raise ValueError("Invalid preview diagnostics.")
    kind, patch, removed = choose(surface, edges, selected_only, previous)
    if len(faces) - len(removed) + len(patch) > 1_000_000:
        raise ValueError("The proposed patch would exceed the one-million-triangle preview budget.")
    verify(surface, patch, removed, edges)
    return surface, origin, kind, patch, removed


def propose(payload):
    _, _, kind, patch, removed = plan(payload)
    return {"indices": patch.ravel().tolist(), "kind": kind, "removedTriangles": removed}


def repair(payload):
    surface, origin, _, patch, removed = plan(payload)
    previous = payload.get("diagnostics", {})
    count = previous.get("manualRepairs", 0)
    warnings = previous.get("warnings", [])
    if (type(count) is not int or count < 0 or not isinstance(warnings, list)
            or not all(isinstance(w, str) for w in warnings)):
        raise ValueError("Invalid previous repair history.")
    faces = np.vstack([np.delete(surface.faces, removed, axis=0), patch])
    used, remap = np.unique(faces, return_inverse=True)
    vertices, faces, report = checked(surface.vertices[used], remap.reshape(-1, 3))
    warnings = [w for w in warnings if w != VALIDATION_WARNING]
    if not report["watertight"]:
        warnings.append(VALIDATION_WARNING)
    surface.budget.check()
    return {"version": 1, "origin": origin, "positions": vertices.ravel().tolist(),
            "indices": faces.ravel().tolist(), "diagnostics": {
                **previous, **report, "manualRepairs": count + 1, "warnings": warnings}}
