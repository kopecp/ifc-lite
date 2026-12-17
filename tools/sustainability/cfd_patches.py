# SPDX-License-Identifier: MPL-2.0
"""Cap actual opening rims, including non-rectangular holes on inclined faces."""
from collections import defaultdict
import numpy as np
import shapely
from shapely import Polygon
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

# Some authoring tools emit millimetre-quantized coordinates. Fit a local
# frame only for finding rims. The cap reuses the actual 3D rim vertices.
PLANE_ERROR = .002
FILLINGS = {"IfcWindow", "IfcWindowStandardCase", "IfcDoor", "IfcDoorStandardCase"}


def frame(vertices, tolerance=PLANE_ERROR):
    center = vertices.mean(axis=0)
    axes = np.linalg.svd(vertices - center, full_matrices=False)[2]
    if np.max(np.abs((vertices - center) @ axes[-1])) > tolerance:
        return None
    return (vertices - center) @ axes[:2].T


def triangulate(polygon, lookup):
    triangles = shapely.get_parts(shapely.constrained_delaunay_triangles(polygon))
    coords = shapely.get_coordinates(triangles)
    if not len(coords) or any(tuple(p) not in lookup for p in coords):
        return []
    return [[lookup[tuple(p)] for p in tri.exterior.coords[:3]] for tri in triangles]


def boundary_caps(vertices, faces, gap):
    """Only cap simple planar loops. Ambiguous junctions are never walked."""
    if not gap:
        return []
    edges, counts = np.unique(np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1),
                              axis=0, return_counts=True)
    links = defaultdict(list)
    for a, b in edges[counts == 1]:
        links[a].append(b)
        links[b].append(a)
    caps, visited = [], set()
    for start in links:
        if start in visited:
            continue
        loop = []
        current = start
        while current not in visited and len(links[current]) == 2:
            visited.add(current)
            a, b = links[current]
            current, previous = (a if not loop or a != loop[-1] else b), current
            loop.append(previous)
        if current != start or not 3 <= len(loop) <= 4096:
            continue
        xy = frame(vertices[loop])
        if xy is None:
            continue
        rim = Polygon(xy)
        if not rim.is_valid or rim.area <= 0 or span(rim) > gap + 1e-6:
            continue
        cap = triangulate(rim, dict(zip(map(tuple, xy), loop)))
        if cap:
            caps.append(cap)
    return caps


def span(polygon):
    rect = polygon.minimum_rotated_rectangle
    coords = shapely.get_coordinates(rect)
    return np.linalg.norm(np.diff(coords, axis=0), axis=1).max()


def through_caps(vertices, faces, gap, budget):
    """Find holes within contiguous flat panels, even across element boundaries.

    An opening through a thick solid has no free edges. Split at creases,
    then consider only the *inner* contours of each planar surface. This
    uses no element identifiers, classes, materials or IFC relationships.
    """
    if not gap:
        return []
    budget.check(len(faces))
    a, b, c = vertices[faces].transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    sizes = np.linalg.norm(normals, axis=1)
    normals /= np.maximum(sizes[:, None], 1e-30)
    # Each edge with exactly two incident faces contributes at most one
    # adjacency. Never form all pairs at a non-manifold junction.
    edges = np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1)
    keys = edges[:, 0].astype(np.int64) * len(vertices) + edges[:, 1]
    order = np.argsort(keys)
    boundaries = np.flatnonzero(np.r_[True, np.diff(keys[order]) != 0, True])
    starts = boundaries[:-1][np.diff(boundaries) == 2]
    pairs = order[starts[:, None] + [0, 1]] // 3
    i, j = pairs.T
    flat = np.abs(np.einsum("ij,ij->i", normals[i], normals[j])) > .9999
    graph = coo_matrix((np.ones(flat.sum()), (i[flat], j[flat])), shape=(len(faces), len(faces)))
    _, labels = connected_components(graph, directed=False)
    # A triangulated annulus has at least six faces and at least as
    # many internal edges as faces. Skip simple strips and rectangles.
    counts = np.bincount(labels)
    internal = np.bincount(labels[i[flat]], minlength=len(counts))
    offsets = np.r_[0, counts.cumsum()]
    order = np.argsort(labels)
    caps = []
    for label in np.flatnonzero((counts >= 6) & (internal >= counts)):
        group = order[offsets[label]:offsets[label + 1]]
        seed = group[sizes[group].argmax()]
        panel = faces[group]
        ids = np.unique(panel)
        if np.max(np.abs((vertices[ids] - a[seed]) @ normals[seed])) > PLANE_ERROR:
            continue
        region, lookup, _ = project_panel(vertices, panel, ids, normals[seed])
        for polygon in shapely.get_parts(region):
            if polygon.geom_type != "Polygon":
                continue
            for ring in polygon.interiors:
                rim = Polygon(ring)
                if rim.area and len(ring.coords) <= 4097 and span(rim) <= gap + 1e-6:
                    cap = triangulate(rim, lookup)
                    if cap:
                        caps.append(cap)
    return caps


def project_panel(vertices, panel, ids, normal):
    u = np.cross(np.eye(3)[np.argmin(np.abs(normal))], normal)
    u /= np.linalg.norm(u)
    basis = np.column_stack((u, np.cross(normal, u)))
    xy = (vertices[ids] - vertices[ids[0]]) @ basis
    lookup = dict(zip(map(tuple, xy), ids))
    projected = xy[np.searchsorted(ids, panel)]
    return shapely.union_all(shapely.polygons(projected)), lookup, basis


def face_groups(triangles, budget):
    """Seed from large facets so a skinny reveal cannot set the wall normal."""
    a, b, c = triangles.transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    sizes = np.linalg.norm(normals, axis=1)
    remaining = sizes > 1e-10
    normals[remaining] /= sizes[remaining, None]
    for i in np.argsort(-sizes):
        if not remaining[i]:
            continue
        budget.check(len(triangles))
        near = np.abs((triangles - a[i]) @ normals[i]).max(axis=1) <= PLANE_ERROR
        group = remaining & near & (np.abs(normals @ normals[i]) > .97)
        remaining[group] = False
        # A triangular opening needs at least three surrounding faces.
        if group.sum() >= 3:
            yield group, normals[i]


def match(rim, candidates):
    # Compare footprint areas in both directions. A single pane inside a
    # large passage, or a distant infill, does not justify sealing it.
    for element, footprint in candidates:
        if footprint.area and rim.intersects(footprint):
            intersection = rim.intersection(footprint).area
            if intersection >= .75 * max(footprint.area, rim.area):
                return element
    return None


def host_caps(vertices, faces, fillings, budget):
    """Cap rims on each face independently. The two sides need not be parallel."""
    caps, sealed, sills = [], set(), defaultdict(list)
    triangles = vertices[faces]
    host = vertices[np.unique(faces)]
    for group, normal in face_groups(triangles, budget):
        ids = np.unique(faces[group])
        origin = vertices[ids[0]]
        region, lookup, basis = project_panel(vertices, faces[group], ids, normal)
        candidates = []
        depths = (host - origin) @ normal
        for element, points in fillings.items():
            budget.check(len(points))
            # The opening must sit inside the depth range of this host.
            depth = (points - origin) @ normal
            if depth.max() < depths.min() - PLANE_ERROR or depth.min() > depths.max() + PLANE_ERROR:
                continue
            hull = shapely.convex_hull(shapely.multipoints((points - origin) @ basis))
            candidates.append((element, hull))
        budget.check(len(candidates) * shapely.get_num_coordinates(region))
        for panel in shapely.get_parts(region):
            if panel.geom_type != "Polygon":
                continue
            for ring in panel.interiors:
                rim = Polygon(ring)
                element = match(rim, candidates)
                if element is None:
                    continue
                cap = triangulate(rim, lookup)
                if cap:
                    caps.extend(cap)
                    sealed.add(element)
            if not candidates:
                continue
            # Doors touching the base leave a notch rather than an inner
            # ring. Use only a single missing chord with a matching infill.
            border = Polygon(panel.exterior)
            for notch in shapely.get_parts(border.convex_hull.difference(border)):
                if notch.geom_type != "Polygon" or notch.area <= 0:
                    continue
                element = match(notch, candidates)
                if element is None:
                    continue
                chord = notch.boundary.difference(border.boundary)
                cap = triangulate(notch, lookup)
                if cap and chord.geom_type == "LineString" and len(chord.coords) == 2:
                    sills[element].append(([lookup[p] for p in chord.coords], cap))
    for element, pair in sills.items():
        if len(pair) != 2:
            continue
        ([a, b], front), ([c, d], back) = pair
        if np.linalg.norm(vertices[a] - vertices[c]) > np.linalg.norm(vertices[a] - vertices[d]):
            c, d = d, c
        caps.extend(front + back + [[a, b, d], [a, d, c]])
        sealed.add(element)
    return caps, sealed
