# SPDX-License-Identifier: MPL-2.0
"""Local planar patches resolve edge-only contacts in a vertical envelope."""
import numpy as np
import shapely
from shapely import LineString, STRtree, box
from cfd_planes import GRID, clean, polygons


def nonmanifold_vertices(faces):
    links = {}
    bad = set()
    for face in faces:
        a, b, c = map(int, face)
        for vertex, start, end in ((a, b, c), (b, c, a), (c, a, b)):
            ring = links.setdefault(vertex, {})
            if start in ring and ring[start] != end:
                bad.add(vertex)
            ring[start] = end
    for vertex, ring in links.items():
        start = next(iter(ring))
        seen = set()
        cursor = start
        # A manifold vertex has one closed cycle, not two disjoint bowtie fans.
        while cursor not in seen and cursor in ring and len(seen) <= len(ring):
            seen.add(cursor)
            cursor = ring[cursor]
        if cursor != start or len(seen) != len(ring):
            bad.add(vertex)
    return sorted(bad)


def patches(vertices, faces, tolerance):
    directed = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges, inverse, counts = np.unique(np.sort(directed, axis=1), return_inverse=True, return_counts=True, axis=0)
    orientation = np.bincount(inverse, weights=np.where(directed[:, 0] < directed[:, 1], 1, -1))
    defective = (counts != 2) | (orientation != 0)
    bad = edges[defective]
    adjacent_by_edge = {tuple(edge): [] for edge in bad}
    for slot in np.flatnonzero(defective[inverse]):
        adjacent_by_edge[tuple(edges[inverse[slot]])].append(faces[slot % len(faces)])
    bad_vertices = nonmanifold_vertices(faces)
    edge_count = len(bad)
    if bad_vertices:
        bad = np.concatenate([bad, np.repeat(np.asarray(bad_vertices)[:, None], 2, axis=1)])
    radius = max(tolerance / 4, GRID * 4)
    regions = []
    for edge in bad:
        a, b = vertices[edge, :2]
        if np.linalg.norm(a - b) <= GRID:
            regions.append(box(a[0] - radius, a[1] - radius, a[0] + radius, a[1] + radius))
            adjacent = adjacent_by_edge.get(tuple(edge), [])
            tips = [vertices[next(i for i in face if i not in edge), :2] for face in adjacent]
            # A microscopic crack can run metres along an otherwise flat wall.
            # Patching only its end simply moves the defect along that crack.
            # Extend the patch to paired, nearly coincident incident face tips.
            for i, p in enumerate(tips):
                for q in tips[i + 1:]:
                    if np.linalg.norm(p - q) < radius / 5 and np.linalg.norm(p - a) > radius:
                        regions.append(LineString([a, (p + q) / 2]).buffer(radius, cap_style="square", join_style="mitre"))
        else:
            regions.append(LineString([a, b]).buffer(radius, cap_style="square", join_style="mitre"))
    return polygons(clean(shapely.union_all(regions, grid_size=GRID))), edge_count, len(bad_vertices)


def patch_diagram(diagram, regions, upper, budget):
    domains = [item[0] for item in diagram]
    tree = STRtree(domains)
    kept = list(domains)
    additions = []
    sign = 1 if upper else -1
    for region in regions:
        budget.check()
        covered = tree.query(region, predicate="intersects")
        if not len(covered):
            continue
        elevations = []
        for i in covered:
            overlap = shapely.intersection(domains[i], region, grid_size=GRID)
            coords = shapely.get_coordinates(overlap)
            if not len(coords):
                continue
            coeff = diagram[i][1]
            elevations.extend((coords @ coeff[:2] + coeff[2]).tolist())
            kept[i] = clean(shapely.difference(kept[i], region, grid_size=GRID))
        if elevations:
            value = max(sign * z for z in elevations) * sign
            additions.append((region, np.array([0., 0., value])))
    result = [(p, diagram[i][1]) for i, region in enumerate(kept) for p in polygons(region)]
    return result + additions


def regularize(top, bottom, vertices, faces, tolerance, budget):
    regions, count, vertices_count = patches(vertices, faces, tolerance)
    return (patch_diagram(top, regions, True, budget), patch_diagram(bottom, regions, False, budget),
            {"patchedContactEdges": count, "patchedContactVertices": vertices_count,
             "patchPlanArea": float(sum(p.area for p in regions)),
             "patchHalfWidth": max(tolerance / 4, GRID * 4)})
