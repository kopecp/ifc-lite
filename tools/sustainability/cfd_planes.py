# SPDX-License-Identifier: MPL-2.0
"""Planar upper/lower diagrams over source triangles, using GEOS overlays."""
import time
import numpy as np
import shapely
from shapely import Polygon, STRtree
from shapely.errors import GEOSException
from cfd_visibility import interior_triangles

GRID = 0.00001


def polygons(geometry):
    if geometry.geom_type == "Polygon":
        return [geometry] if geometry.area > GRID**2 else []
    return [p for child in getattr(geometry, "geoms", []) for p in polygons(child)]


def clean(geometry):
    return shapely.union_all(polygons(shapely.make_valid(geometry)), grid_size=GRID)


def close_gaps(geometry, distance):
    if not distance:
        return geometry
    radius = distance / 2 + GRID
    # Mitre joins retain straight architectural corners. The parameter is the
    # full gap width, unlike a morphological radius or voxel resolution.
    return clean(geometry.buffer(radius, join_style="mitre", mitre_limit=10)
                 .buffer(-radius, join_style="mitre", mitre_limit=10))


class Budget:
    def __init__(self):
        self.started = time.monotonic()
        self.work = 0

    def check(self, work=1):
        self.work += work
        if self.work > 2_000_000 or time.monotonic() - self.started > 150:
            raise ValueError("Planar overlay work/time budget exceeded. Increase detail tolerance or select fewer models. No partial shell was returned.")


def source_planes(positions, indices, parts, tolerance, gap, budget):
    allowed = np.ones(len(indices), dtype=bool)
    excluded = ("IfcFurnishing", "IfcFurniture", "IfcFlow", "IfcDistribution", "IfcAnnotation", "IfcFastener",
                "IfcRailing", "IfcTransport", "IfcStair", "IfcMember")
    class_counts = {}
    for part in parts:
        budget.check()
        start = part["firstTriangle"]
        skip = part["ifcType"].startswith(excluded)
        if part["ifcType"] == "IfcBuildingElementProxy" and part["triangleCount"]:
            vertices = positions[indices[start:start + part["triangleCount"]]].reshape(-1, 3)
            extent = np.ptp(vertices, axis=0)
            skip = extent.max() < 3 or min(extent[:2]) < .2 or np.prod(extent[:2]) < 1
        if skip:
            allowed[start:start + part["triangleCount"]] = False
            class_counts[part["ifcType"]] = class_counts.get(part["ifcType"], 0) + part["triangleCount"]
    selected = indices[allowed]
    triangles = positions[selected]
    normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    keep = (np.abs(normals[:, 2]) > GRID**2) & (np.abs(normals[:, 2]) > np.linalg.norm(normals, axis=1) * .02)
    triangles, normals = triangles[keep], normals[keep]
    if not len(triangles):
        raise ValueError("No non-vertical source faces define an enclosed building. Include roofs or slabs.")
    # Browser workers can finish identical mesh batches in different orders.
    # Canonicalize by geometry before choosing a representative in each
    # near-coplanar cluster or overlaying its triangles.
    order = np.lexsort(triangles.reshape(len(triangles), 9).T[::-1])
    triangles, normals = triangles[order], normals[order]
    hidden = interior_triangles(triangles, normals, budget)
    triangles, normals = triangles[~hidden], normals[~hidden]
    coefficients = np.column_stack((-normals[:, :2] / normals[:, 2, None],
        np.einsum("ij,ij->i", normals, triangles[:, 0]) / normals[:, 2]))
    extent = max(float(np.ptp(positions[:, :2], axis=0).max()), 1)
    # Cluster only within a documented fraction of the user's metric tolerance.
    precision = np.array([tolerance / (extent * 8), tolerance / (extent * 8), tolerance / 8])
    keys, first, groups = np.unique(np.rint(coefficients / precision).astype(np.int64),
                                  axis=0, return_index=True, return_inverse=True)
    domains = shapely.polygons(triangles[:, :, :2])
    order = np.argsort(groups)
    ends = np.cumsum(np.bincount(groups))
    result = []
    detail_filtered = 0
    detail_area = 0.
    begin = 0
    for group, end in enumerate(ends):
        budget.check()
        triangles = shapely.set_precision(domains[order[begin:end]], GRID)
        try:
            dissolved = shapely.coverage_union_all(triangles)
            # Coverage union cancels tessellation edges in linear time. Separate
            # element domains may overlap, so their remaining polygon shells
            # still go through a genuine union (never make_valid's parity fill).
            region = shapely.union_all(shapely.get_parts(dissolved), grid_size=GRID)
        except GEOSException:
            # Non-coverage tessellation, e.g. coincident or crossing triangles.
            region = shapely.union_all(triangles, grid_size=GRID)
        begin = end
        region = clean(region.simplify(tolerance, preserve_topology=True))
        region = close_gaps(region, gap)
        if region.area < tolerance * tolerance:
            detail_filtered += 1
            detail_area += region.area
            continue
        coeff = coefficients[first[group]]
        result.append((region, coeff))
    return result, {"excludedTriangles": int((~allowed).sum()), "excludedClasses": class_counts,
                    "provenInteriorTriangles": int(hidden.sum()), "detailFilteredPlanes": detail_filtered,
                    "detailFilteredProjectedArea": float(detail_area)}


def positive_half_plane(coeff, bounds):
    """Clip a rectangle by ax+by+c>=0 without a sampled height field."""
    x0, y0, x1, y1 = bounds
    points = [(x0 - 1, y0 - 1), (x1 + 1, y0 - 1), (x1 + 1, y1 + 1), (x0 - 1, y1 + 1)]
    output = []
    for p, q in zip(points, points[1:] + points[:1]):
        dp, dq = coeff[0] * p[0] + coeff[1] * p[1] + coeff[2], coeff[0] * q[0] + coeff[1] * q[1] + coeff[2]
        if dp >= 0:
            output.append(p)
        if (dp >= 0) != (dq >= 0):
            t = dp / (dp - dq)
            output.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return Polygon(output) if len(output) >= 3 else Polygon()


def envelope(planes, upper, budget):
    """Retain the highest/lowest original plane at each covered XY location."""
    domains = [item[0] for item in planes]
    coefficients = np.asarray([item[1] for item in planes])
    tree = STRtree(domains)
    sign = 1 if upper else -1
    result = []
    for i, (domain, coeff) in enumerate(planes):
        budget.check()
        # A broad roof/slab commonly covers thousands of internal details.
        # Prove full occlusion before any costly polygon overlay.
        containing = tree.query(domain, predicate="within")
        containing = containing[containing != i]
        if len(containing):
            differences = (coefficients[containing] - coeff) * sign
            x0, y0, x1, y1 = domain.bounds
            corners = np.array([[x0, y0, 1], [x1, y0, 1], [x1, y1, 1], [x0, y1, 1]])
            heights = differences @ corners.T
            higher = np.all(heights > GRID, axis=1)
            equal = np.all(np.abs(heights) <= GRID, axis=1) & (containing < i)
            if np.any(higher | equal):
                continue
        occluders = []
        for j in tree.query(domain, predicate="intersects"):
            if i == j:
                continue
            budget.check()
            difference = (planes[j][1] - coeff) * sign
            if np.linalg.norm(difference[:2]) < 1e-10:
                if difference[2] > GRID or (abs(difference[2]) <= GRID and j < i):
                    occluders.append(domains[j])
            else:
                half = positive_half_plane(difference, domain.bounds)
                if not half.is_empty:
                    occluders.extend(polygons(shapely.intersection(domains[j], half, grid_size=GRID)))
        region = (shapely.difference(domain, shapely.union_all(occluders, grid_size=GRID), grid_size=GRID)
                  if occluders else domain)
        for polygon in polygons(clean(region)):
            result.append((polygon, coeff))
    return result
