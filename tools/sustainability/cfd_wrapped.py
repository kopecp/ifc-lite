# SPDX-License-Identifier: MPL-2.0
"""Identify a short, annular reveal on a wrapped preview with uneven adjacent facets."""
import numpy as np
from shapely import Polygon
from cfd_patches import PLANE_ERROR, frame


def _front(surface, start, tolerance):
    # The tessellated wall around a rim may be uneven. Use normals only
    # for searching, then test the rim itself against the strict plane fit.
    ring = surface.loop(start, planar=True, wrapped=True)
    if not ring:
        return None
    normal = surface.normal(start // 3)
    points = surface.vertices[surface.edges[ring, 0]]
    origin = points.mean(axis=0)
    offsets = points - origin
    axes = np.linalg.svd(offsets, full_matrices=False)[2]
    axis = axes[-1] if axes[-1] @ normal > 0 else -axes[-1]
    if axis @ normal < .9 or np.max(np.abs(offsets @ axis)) > tolerance:
        return None
    basis = np.column_stack((axes[0], np.cross(axis, axes[0])))
    polygon = Polygon(offsets @ basis)
    if not polygon.is_valid or polygon.area <= 0 or polygon.exterior.is_ccw:
        return None
    return ring, origin, axis, basis, polygon


def _strip(surface, front, origin, axis, cut, span, tolerance):
    """Cross the reveal up to a ring of edges behind a local depth cut."""
    borders, removed, back = set(front), set(), {}
    pending = [surface.twin(front[0])]
    while pending:
        surface.budget.check()
        edge = pending.pop()
        if edge is None or len(removed) > 32768 or len(back) > 4096:
            return None
        if edge in borders:
            borders.remove(edge)
            continue
        face = edge // 3
        if face in removed:
            continue
        a, b = surface.edges[edge]
        if np.min((origin - surface.vertices[[a, b]]) @ axis) > cut:
            if a in back:
                return None
            back[a] = edge
            continue
        offsets = origin - surface.vertices[surface.faces[face]]
        if (np.max(np.abs(offsets)) > 2 * span or np.min(offsets @ axis) < -tolerance
                or abs(surface.normal(face) @ axis) > .9):
            return None
        removed.add(face)
        pending.extend(surface.twin(3 * face + i) for i in range(3))
    if borders or not removed or len(back) < 3 or any(e // 3 in removed for e in back.values()):
        return None
    # All boundary edges must form exactly one second simple directed loop.
    start = current = min(back)
    ring = []
    while current in back:
        edge = back.pop(current)
        ring.append(edge)
        current = surface.edges[edge, 1]
    if back or current != start:
        return None
    strip = sorted(removed)
    if 2 * len(np.unique(surface.faces[strip])) != len(strip) + len(front) + len(ring):
        return None
    return ring, strip


def _opposite(surface, back, origin, axis, basis, polygon, tolerance):
    points = surface.vertices[surface.edges[back, 0]]
    if frame(points, tolerance) is None:
        return False
    projected = Polygon((points - origin) @ basis)
    if not projected.is_valid or not projected.exterior.is_ccw:
        return False
    if projected.intersection(polygon).area < .8 * max(polygon.area, projected.area):
        return False
    # A depth cut through a blind recess also forms an annulus. Require
    # actual back-facing wall facets along most of the far perimeter.
    lengths = np.linalg.norm(np.roll(points, -1, axis=0) - points, axis=1)
    dots = np.array([surface.normal(e // 3) @ axis for e in back])
    return dots.max() < .3 and lengths[dots < -.4].sum() > .5 * lengths.sum()


def wrapped_patch(surface, edges, cap, offset):
    """Return one verified pair of caps, or decline an ambiguous wrapped rim."""
    # Refitting can place neighbouring vertices anywhere between the source
    # plane and the wrap offset. Only the search tolerance changes. Both caps
    # reuse every original 3D vertex without flattening either rim.
    if type(offset) not in (int, float) or not 0 <= offset <= .005:
        raise ValueError("Invalid 3D wrap offset.")
    tolerance = max(PLANE_ERROR, offset)
    candidates = {}
    # A click near the silhouette can pick the far rim. Try both ends
    # of the selection and bound the work independently of click count.
    anchors = sorted(edges)
    anchors = [anchors[i] for i in np.linspace(0, len(edges) - 1, min(4, len(edges)), dtype=int)]
    for seed in (e for pair in anchors for e in surface.incident(*pair)):
        panel = _front(surface, int(seed), tolerance)
        if panel is None:
            continue
        front, origin, axis, basis, polygon = panel
        # Estimate local wall thickness from the opposite vertices of the
        # first row of reveal triangles. Rounded corners shorten some samples.
        twins = np.array([surface.twin(e) for e in front])
        tips = surface.faces[twins // 3, (twins + 2) % 3]
        depth = np.quantile((origin - surface.vertices[tips]) @ axis, .75)
        span = np.linalg.norm(np.ptp(surface.vertices[surface.edges[front, 0]], axis=0))
        if not 2 * tolerance < depth < span:
            continue
        # A subdivided reveal may have no triangle spanning its full depth.
        # Even the deepest trial stops before crossing a back-facing panel.
        for fraction in (.5, .75, 1.25):
            strip = _strip(surface, front, origin, axis, fraction * depth, span, tolerance)
            if strip is None:
                continue
            back, removed = strip
            rims = {tuple(sorted(surface.edges[e])) for e in front + back}
            if not edges.issubset(rims) or not _opposite(surface, back, origin, axis, basis, polygon, tolerance):
                continue
            key = tuple(removed)
            if key not in candidates:
                patch = np.vstack([cap(surface.vertices, surface.edges[ring, 0], tolerance) for ring in (front, back)])
                candidates[key] = (patch, removed)
    return next(iter(candidates.values())) if len(candidates) == 1 else None
