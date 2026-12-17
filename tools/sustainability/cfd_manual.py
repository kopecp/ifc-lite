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

    def loop(self, start, planar):
        """Follow one free rim, or the boundary of the incident planar panel."""
        origin = self.vertices[self.edges[start, 0]]
        normal = self.normal(start // 3)
        edge, ring, seen = start, [], set()
        while edge not in seen and len(ring) <= 4096 and len(seen) < 65536:
            self.budget.check()
            seen.add(edge)
            other = self.twin(edge)
            cross = other is not None
            if cross and planar:
                dot = self.normal(other // 3) @ normal
                point = self.vertices[self.edges[next_edge(other), 1]]
                cross = dot > .9999 and abs((point - origin) @ normal) <= PLANE_ERROR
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
        if planar:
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
            if edge is None:
                # The reveal ends on a free edge. A complete front contour
                # can still support a draft cap, without deleting any faces.
                return [], []
            if len(removed) > 32768:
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


def cap(vertices, ids):
    """Triangulate with the opposite winding to the existing directed rim."""
    xy = frame(vertices[ids])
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


def check_span(vertices, pairs):
    lengths = np.linalg.norm(vertices[pairs[:, 0]] - vertices[pairs[:, 1]], axis=1)
    if np.linalg.norm(np.ptp(vertices[pairs.ravel()], axis=0)) > 8 * lengths.sum():
        raise ValueError("The selected edges are too far apart. Select more of the rim.")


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
        check_span(surface.vertices, pairs)
    return cap(surface.vertices, ids)


def sheet(surface, edges):
    """A solid edge has two directions. Infer connectors only for a unique simple ring."""
    links = {}
    for a, b in sorted(edges):
        links.setdefault(a, []).append(b)
        links.setdefault(b, []).append(a)
    ends = sorted(a for a, neighbours in links.items() if len(neighbours) == 1)
    if len(ends) > 4 or any(len(neighbours) > 2 for neighbours in links.values()):
        raise ValueError("Select one or two unbranched chains along the missing surface.")
    chains = []
    for start in ends or [min(links)]:
        if not links[start]:
            continue
        chain = [start]
        while links[chain[-1]]:
            a = chain[-1]
            b = links[a].pop()
            links[b].remove(a)
            if b == start:
                break
            chain.append(b)
        chains.append(chain)
    if any(links.values()):
        raise ValueError("The selection includes an unrelated closed loop.")
    ids = chains[0]
    if len(chains) == 2:
        check_span(surface.vertices, np.asarray(sorted(edges)))
        xy = frame(surface.vertices[ids + chains[1]])
        if xy is None:
            raise ValueError("Selected edges are not planar. Choose a smaller patch.")
        reverse = np.vstack([xy[:len(ids)], xy[len(ids):][::-1]])
        forward_ok, reverse_ok = Polygon(xy).is_valid, Polygon(reverse).is_valid
        if forward_ok == reverse_ok:
            raise ValueError("No unique simple patch. Select more of the rim.")
        ids = ids + (chains[1] if forward_ok else chains[1][::-1])
    patch = cap(surface.vertices, ids)
    # Follow the winding of any free edges first. Otherwise prefer the
    # orientation of the adjacent faces lying in the plane of the patch.
    a, b, c = surface.vertices[patch[0]]
    normal = np.cross(b - a, c - a)
    normal /= np.linalg.norm(normal)
    score = 0
    for a, b in zip(ids, ids[1:] + ids[:1]):
        incident = surface.incident(a, b)
        if len(incident) == 1:
            return patch if surface.edges[incident[0], 0] == a else patch[:, ::-1]
        if len(incident) > 2:
            raise ValueError("A proposed connector is non-manifold.")
        for edge in incident:
            alignment = normal @ surface.normal(edge // 3)
            if abs(alignment) > .9999:
                score += alignment
    return patch if score >= 0 else patch[:, ::-1]


def choose(surface, edges, selected_only):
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
        return "sheet", sheet(surface, edges), []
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
                patch = cap(surface.vertices, surface.edges[front, 0])
                if back:
                    patch = np.vstack([patch, cap(surface.vertices, surface.edges[back, 0])])
                candidates.append(("through" if back else "sheet", patch, removed))
        if len(candidates) == 1:
            return candidates[0]
    raise ValueError("No unique opening matches those edges. Select edges along the same rim.")


def verify(surface, patch, removed, edges, kind):
    vertices, faces = surface.vertices, surface.faces
    bounds = vertices[patch.ravel()]
    picked = vertices[np.asarray(sorted(edges)).ravel()]
    if np.linalg.norm(np.ptp(bounds, axis=0)) > 16 * np.linalg.norm(np.ptp(picked, axis=0)):
        raise ValueError("The opening extends far beyond the selection. Pick edges farther apart on its rim.")
    if kind != "sheet" and not removed:
        distinct = np.diff(surface.keys) != 0
        free = surface.order[np.r_[True, distinct] & np.r_[distinct, True]]
        degrees = np.bincount(surface.edges[free].ravel(), minlength=len(vertices))
        if np.any(degrees[patch] != 2):
            raise ValueError("The selected rim branches at a vertex. Choose a simple boundary.")
    # CGAL can overlook a duplicate triangle sharing all three vertices.
    # A draft sheet may add a third incident face on its perimeter, never
    # along an existing diagonal traversed both ways inside the patch.
    directed = set()
    if kind == "sheet":
        directed = {tuple(edge) for edge in patch[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)}
    deleted = set(removed)
    for face in patch:
        for a, b, c in zip(face, np.roll(face, -1), np.roll(face, -2)):
            used = surface.incident(a, b)
            if len(used) > 2:
                raise ValueError("A proposed connector is non-manifold.")
            for other in used:
                if other // 3 in deleted:
                    continue
                third = len(used) == 2 and (a, b) in directed and (b, a) not in directed
                if (surface.edges[other, 0] == a and not third) or c in faces[other // 3]:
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
    surface = Surface(vertices, faces.astype(np.int64, copy=False))
    selected_only = payload.get("selectedOnly", False)
    if type(selected_only) is not bool:
        raise ValueError("selectedOnly must be boolean.")
    previous = payload.get("diagnostics", {})
    if not isinstance(previous, dict):
        raise ValueError("Invalid preview diagnostics.")
    kind, patch, removed = choose(surface, edges, selected_only)
    if len(faces) - len(removed) + len(patch) > 1_000_000:
        raise ValueError("The proposed patch would exceed the one-million-triangle preview budget.")
    verify(surface, patch, removed, edges, kind)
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
