# SPDX-License-Identifier: MPL-2.0
"""Conforming caps and vertical interfaces for planar envelope diagrams."""
from collections import defaultdict
import numpy as np
import shapely
from shapely import Polygon, STRtree
from cfd_planes import GRID, polygons


def height(coeff, xy):
    return float(coeff[0] * xy[0] + coeff[1] * xy[1] + coeff[2])


def xy_key(point):
    return tuple(round(float(c) / GRID) * GRID for c in point[:2])


def diagram_cells(top, bottom, budget):
    top_tree = STRtree([p[0] for p in top])
    bottom_tree = STRtree([p[0] for p in bottom])
    boundaries = [p.boundary for p, _ in top + bottom]
    noded = shapely.union_all(boundaries, grid_size=GRID)
    cells = []
    for cell in shapely.get_parts(shapely.polygonize(shapely.get_parts(noded))):
        budget.check()
        point = cell.representative_point()
        upper = top_tree.query(point, predicate="intersects")
        lower = bottom_tree.query(point, predicate="intersects")
        if not len(upper) or not len(lower):
            continue
        a, b = top[upper[0]][1], bottom[lower[0]][1]
        if height(a, point.coords[0]) - height(b, point.coords[0]) <= GRID:
            continue
        cells.append((shapely.orient_polygons(cell), a, b))
    if not cells:
        raise ValueError("The source planes enclose no volume. Include the building's top and bottom faces.")
    return cells


class Mesh:
    def __init__(self):
        self.positions = []
        self.faces = []
        self.vertices = {}
        self.face_keys = set()

    def vertex(self, point):
        key = tuple(round(float(c) / GRID) for c in point)
        if key not in self.vertices:
            self.vertices[key] = len(self.positions)
            self.positions.append(tuple(c * GRID for c in key))
        return self.vertices[key]

    def triangle(self, points, reverse=False):
        face = [self.vertex(p) for p in points]
        if len(set(face)) < 3:
            return
        if reverse:
            face.reverse()
        key = tuple(sorted(face))
        if key in self.face_keys:
            return
        self.face_keys.add(key)
        self.faces.append(face)


def triangulate(polygon):
    for triangle in shapely.get_parts(shapely.constrained_delaunay_triangles(polygon)):
        points = list(triangle.exterior.coords)[:3]
        cross = ((points[1][0] - points[0][0]) * (points[2][1] - points[0][1])
                 - (points[1][1] - points[0][1]) * (points[2][0] - points[0][0]))
        yield points if cross > 0 else points[::-1]


def node_height_crossings(cells):
    edges = defaultdict(list)
    for cell, upper, lower in cells:
        for ring in [cell.exterior, *cell.interiors]:
            coords = [xy_key(p) for p in ring.coords]
            for p, q in zip(coords, coords[1:]):
                if p != q:
                    edges[tuple(sorted((p, q)))].extend([upper, lower])
    split = {}
    for (p, q), planes in edges.items():
        values = {0.: p, 1.: q}
        for i, a in enumerate(planes):
            for b in planes[i + 1:]:
                d0, d1 = height(a - b, p), height(a - b, q)
                if d0 * d1 < 0 and abs(d0 - d1) > GRID:
                    t = d0 / (d0 - d1)
                    # Keep this point on the source edge. Rounding it before
                    # triangulation can kink two adjacent rings in opposite
                    # directions and manufacture microscopic vertical cracks.
                    values[t] = (p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]))
        split[(p, q)] = [values[t] for t in sorted(values)]
    output = []
    for cell, upper, lower in cells:
        rings = []
        for ring in [cell.exterior, *cell.interiors]:
            coords = [xy_key(p) for p in ring.coords]
            nodes = []
            for p, q in zip(coords, coords[1:]):
                if p == q:
                    continue
                edge = split[tuple(sorted((p, q)))]
                nodes.extend((edge if p < q else edge[::-1])[:-1])
            rings.append(nodes)
        rebuilt = Polygon(rings[0], rings[1:])
        if not rebuilt.is_valid:
            rebuilt = shapely.make_valid(rebuilt)
        output.extend((p, upper, lower) for p in polygons(rebuilt))
    return output


def build_mesh(cells, budget, tolerance=.001):
    cells = node_height_crossings(cells)
    mesh = Mesh()
    edges = defaultdict(list)
    levels = defaultdict(set)
    for cell, upper, lower in cells:
        budget.check()
        for ring in [cell.exterior, *cell.interiors]:
            coords = [xy_key(p) for p in ring.coords]
            for p in coords[:-1]:
                levels[p].update((height(upper, p), height(lower, p)))
            for p, q in zip(coords, coords[1:]):
                if p != q:
                    edges[tuple(sorted((p, q)))].append((p, q, upper, lower))
    # Snap only coincident edge heights within a small fraction of the metric
    # tolerance. Steep source planes amplify XY overlay roundoff at shared nodes.
    for p, values in levels.items():
        groups = []
        for value in sorted(values):
            if not groups or value - groups[-1][0] > max(GRID * 2, tolerance / 10):
                groups.append([value])
            else:
                groups[-1].append(value)
        levels[p] = [sum(group) / len(group) for group in groups]

    def level(coeff, p):
        value = height(coeff, p)
        return min(levels[xy_key(p)], key=lambda candidate: abs(candidate - value))

    for cell, upper, lower in cells:
        for triangle in triangulate(cell):
            mesh.triangle([(*p, level(upper, p)) for p in triangle])
            mesh.triangle([(*p, level(lower, p)) for p in triangle], reverse=True)

    def wall(p, q, low, high):
        lo = [level(low, point) for point in (p, q)]
        hi = [level(high, point) for point in (p, q)]
        if max(hi[i] - lo[i] for i in (0, 1)) <= GRID:
            return
        if min(hi[i] - lo[i] for i in (0, 1)) < -GRID:
            raise ValueError("Intersecting height intervals require a full 3D envelope. This source cannot be exported by the planar method.")
        # Node vertical endpoints with ALL heights incident at this XY vertex.
        # This prevents a terrace meeting a taller facade from leaving T-junctions.
        left = sorted({lo[0], hi[0], *[z for z in levels[p] if lo[0] < z < hi[0]]})
        right = sorted({lo[1], hi[1], *[z for z in levels[q] if lo[1] < z < hi[1]]})
        profile = Polygon([(0, z) for z in left] + [(1, z) for z in right[::-1]])
        if profile.area <= GRID:
            return
        for triangle in triangulate(profile):
            mesh.triangle([(p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), z) for t, z in triangle])

    for entries in edges.values():
        budget.check()
        if len(entries) > 2:
            raise ValueError("More than two planar cells share an edge. Refine the detail tolerance.")
        if len(entries) == 1:
            p, q, upper, lower = entries[0]
            wall(p, q, lower, upper)
            continue
        for i, (p, q, upper, lower) in enumerate(entries):
            _, _, other_top, other_bottom = entries[1 - i]
            midpoint = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
            low, high = height(lower, midpoint), height(upper, midpoint)
            other_low, other_high = height(other_bottom, midpoint), height(other_top, midpoint)
            if other_high <= low + GRID or other_low >= high - GRID:
                wall(p, q, lower, upper)
            else:
                if other_low > low + GRID:
                    wall(p, q, lower, other_bottom)
                if other_high < high - GRID:
                    wall(p, q, other_top, upper)
    return np.asarray(mesh.positions, dtype=np.float64), np.asarray(mesh.faces, dtype=np.int64)
