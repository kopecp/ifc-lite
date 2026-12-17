# SPDX-License-Identifier: MPL-2.0
"""Read-only exterior CFD surface from canonical IFC Lite triangle meshes."""
import json
import math
import struct
import time
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from cfd_source import Budget, compact, prepare
from cfd_patches import through_caps
from cfd_exterior import exterior, fit_panels, intersections, wrap
from cfd_regularize import nonmanifold_vertices

VALIDATION_WARNING = "The surface failed validation. Review open edges, contacts and intersections in the report."


def decode(payload):
    """Versioned little-endian arrays avoid JSON expansion of large federations."""
    if len(payload) < 16 or payload[:8] != b"IFCCFD2\0":
        raise ValueError("Invalid CFD binary header.")
    size = struct.unpack_from("<I", payload, 8)[0]
    if size > 16 * 1024**2 or 16 + size > len(payload):
        raise ValueError("Invalid CFD metadata size.")
    metadata = json.loads(payload[16:16 + size])
    if not isinstance(metadata, dict):
        raise ValueError("CFD metadata must be an object.")
    p, i = metadata.get("positionValues"), metadata.get("indexValues")
    if type(p) is not int or type(i) is not int or p <= 0 or i <= 0:
        raise ValueError("Invalid CFD array lengths.")
    start = ((16 + size + 7) // 8) * 8
    if start + p * 8 + i * 4 != len(payload):
        raise ValueError("CFD binary array lengths do not match the payload.")
    metadata["positions"] = np.frombuffer(payload, dtype="<f8", count=p, offset=start)
    metadata["indices"] = np.frombuffer(payload, dtype="<u4", count=i, offset=start + p * 8)
    return metadata


def validated(payload):
    if not isinstance(payload, dict) or payload.get("version") != 1:
        raise ValueError("Unsupported CFD input version.")
    gap = payload.get("gapTolerance", 1.)
    seal = payload.get("sealOpenings", True)
    if type(gap) not in (int, float) or not math.isfinite(gap) or not 0 <= gap <= 2:
        raise ValueError("Gap tolerance must be finite and between 0 and 2 metres.")
    if type(payload.get("allowWrap", True)) is not bool:
        raise ValueError("allowWrap must be boolean.")
    if type(seal) is not bool:
        raise ValueError("sealOpenings must be boolean.")
    raw_positions, raw_indices = payload.get("positions"), payload.get("indices")
    if not isinstance(raw_positions, (list, np.ndarray)) or not isinstance(raw_indices, (list, np.ndarray)):
        raise ValueError("CFD positions and indices must be arrays.")
    if not len(raw_positions) or len(raw_positions) % 3 or not len(raw_indices) or len(raw_indices) % 3:
        raise ValueError("Invalid position or triangle array length.")
    positions = np.asarray(raw_positions, dtype=np.float64).reshape(-1, 3)
    indices = np.asarray(raw_indices)
    if not np.isfinite(positions).all() or np.max(np.abs(positions)) > 1e7:
        raise ValueError("Input geometry must have finite rebased coordinates.")
    if indices.dtype.kind not in "iu" or indices.min() < 0 or indices.max() >= len(positions):
        raise ValueError("Triangle indices must address existing vertices.")
    origin = payload.get("origin", [0, 0, 0])
    if not isinstance(origin, list) or len(origin) != 3 or not all(type(v) in (int, float) and math.isfinite(v) for v in origin):
        raise ValueError("Origin must contain three finite numbers.")
    parts = payload.get("parts", [])
    if not isinstance(parts, list):
        raise ValueError("Invalid CFD element ranges.")
    seen = {}
    end = 0
    for part in parts:
        if not isinstance(part, dict) or not isinstance(part.get("ifcType"), str):
            raise ValueError("Invalid CFD element class.")
        a, b = part.get("firstTriangle"), part.get("triangleCount")
        if type(a) is not int or type(b) is not int or min(a, b) < 0 or a + b > len(indices) // 3:
            raise ValueError("Invalid CFD element triangle range.")
        if a < end:
            raise ValueError("CFD element ranges must be ordered and disjoint.")
        end = a + b
        for key in ("elementId", "hostElementId"):
            if key in part and (type(part[key]) is not int or part[key] <= 0):
                raise ValueError("Invalid CFD element identifier.")
        if "elementId" in part:
            identity = part["ifcType"], part.get("hostElementId")
            if seen.setdefault(part["elementId"], identity) != identity:
                raise ValueError("Conflicting identities for one CFD element.")
    return positions, indices.reshape(-1, 3), gap, origin, parts, seal


def mesh_diagnostics(vertices, faces):
    directed = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges, inverse, counts = np.unique(np.sort(directed, axis=1), return_inverse=True, return_counts=True, axis=0)
    directions = np.where(directed[:, 0] < directed[:, 1], 1, -1)
    orientation = np.bincount(inverse, weights=directions, minlength=len(edges))
    a, b, c = vertices[faces[:, 0]], vertices[faces[:, 1]], vertices[faces[:, 2]]
    volume = float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)
    area = float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2)
    degenerate = int(np.count_nonzero(np.linalg.norm(np.cross(b - a, c - a), axis=1) == 0))
    graph = coo_matrix((np.ones(len(edges)), (edges[:, 0], edges[:, 1])), shape=(len(vertices), len(vertices))).tocsr()
    components = connected_components(graph, directed=False, return_labels=False)
    return {"boundaryEdges": int(np.count_nonzero(counts == 1)),
            "nonManifoldEdges": int(np.count_nonzero(counts > 2)),
            "orientationErrors": int(np.count_nonzero(orientation)),
            "volume": volume, "area": area, "components": int(components), "degenerateTriangles": degenerate,
            "nonManifoldVertices": len(nonmanifold_vertices(faces)),
            "outputTriangles": len(faces), "outputVertices": len(vertices)}


def checked(points, faces, *, direct=False):
    # Identity in an STL is determined by the stored Float32 triples.
    vertices, remap = np.unique(points.astype(np.float32).astype(np.float64), axis=0, return_inverse=True)
    faces = remap[faces]
    collapsed = 0
    if direct:
        # A subdivision can leave an edge shorter than one Float32 step.
        # Discard only faces reduced to a line by welding, never an entire
        # component, a duplicate surface or a face with three distinct IDs.
        keep = np.all(np.diff(np.sort(faces, axis=1), axis=1) != 0, axis=1)
        if not keep.all() and len(np.unique(faces[keep])) == len(vertices):
            collapsed = int((~keep).sum())
            faces = faces[keep]
    report = mesh_diagnostics(vertices, faces)
    report["collapsedAtStlPrecision"] = collapsed
    a, b, c = vertices[faces].transpose(1, 0, 2)
    valid = np.any(np.cross(b - a, c - a) != 0, axis=1)
    report["selfIntersections"] = len(intersections(vertices, faces[valid])) if valid.any() else 0
    report["watertight"] = report["volume"] > 0 and not any(report[k] for k in (
        "selfIntersections", "boundaryEdges", "nonManifoldEdges", "nonManifoldVertices",
        "orientationErrors", "degenerateTriangles"))
    return vertices, faces, report


def repaired(vertices, faces, gap):
    radius = gap / 2
    offset = min(.005, radius / 20)
    # Reject unreasonable refinement requests before entering native code.
    if np.max(np.ptp(vertices, axis=0)) / radius > 4000:
        raise ValueError("Repair span too small for this model. Increase it, select a smaller scope or use zero for direct extraction.")
    points, facets = wrap(vertices, faces, radius, offset)
    fitted, moved = fit_panels(points, facets, vertices, faces, offset)
    # Two sides of a thin sheet can project to the same physical face.
    # Withdraw only the moves incident on a new intersection.
    for _ in range(2):
        bad = intersections(fitted.astype(np.float32).astype(np.float64), facets)
        if not len(bad):
            break
        fitted[facets[bad]] = points[facets[bad]]
        moved = int(np.any(fitted != points, axis=1).sum())
    v, f, report = checked(fitted, facets)
    if moved and not report["watertight"]:
        v, f, report = checked(points, facets)
        moved = 0
    report.update(extraction="alpha-wrap", wrapRadius=radius, wrapOffset=offset, projectedVertices=moved)
    return v, f, report


def build(payload):
    positions, indices, gap, origin, parts, seal = validated(payload)
    budget = Budget()
    filter_details = payload.get("filterDetails", True)
    if type(filter_details) is not bool:
        raise ValueError("filterDetails must be boolean.")
    v, f, source = prepare(positions, indices, parts, gap, seal, budget, filter_details)
    if np.linalg.matrix_rank(v - v[0]) < 3:
        raise ValueError("The selected surfaces enclose no volume. Include the building sides, top and bottom.")
    warnings = []
    # Large intersecting soups can exhaust the local worker before exact
    # subdivision finishes. A zero span always requests direct extraction.
    allow_wrap = payload.get("allowWrap", True)
    can_wrap = gap > 0 and allow_wrap
    complex_input = can_wrap and len(f) > 25000 and len(intersections(v, f, first=True)) > 0
    # Split contacts first, so that a single hole crossing several panels
    # also has a contiguous rim. Large soups use the raw connected panels
    # before wrapping, without requiring the expensive full subdivision.
    surface, triangles = (v, f) if complex_input else exterior(v, f)
    patches = through_caps(surface, triangles, gap, budget)
    if patches:
        source["patchedHoles"] += len(patches)
        surface, triangles = compact(surface, np.vstack([triangles, *patches]))
        if not complex_input:
            surface, triangles = exterior(surface, triangles)
    if not complex_input:
        vertices, faces, summary = checked(surface, triangles, direct=True)
        summary.update(extraction="source-faces")
    # A simple mesh with an unpatched opening above the limit stays open.
    # Wrapping it would invent a second skin on the inside of the walls.
    if complex_input or (can_wrap and not summary["watertight"] and
                         (not summary["boundaryEdges"] or len(intersections(v, f, first=True)))):
        budget.check()
        vertices, faces, summary = repaired(surface, triangles, gap)
        reason = "Complex intersecting geometry" if complex_input else "Defects in the direct exterior"
        warnings.append(f"{reason} required 3D wrapping. Target opening width {gap:g} m, "
                        f"wrap offset {summary['wrapOffset'] * 1000:g} mm before refitting. "
                        "Corners can round and narrow passages can close. The offset is not a bound on local deviations.")
    if summary["collapsedAtStlPrecision"]:
        warnings.append(f"{summary['collapsedAtStlPrecision']} subdivision triangles collapsed to edges at STL precision and were removed before validation.")
    if source["excludedTriangles"]:
        warnings.append("Detail filtering omitted some classes. Review excluded triangles or turn off the detail filter.")
    unmatched = source["linkedOpenings"] - source["sealedOpenings"]
    if unmatched:
        warnings.append(f"{unmatched} linked windows or doors could not be matched to a rim. Their meshes were retained.")
    if not summary["watertight"]:
        warnings.append(VALIDATION_WARNING)
    budget.check()
    summary.update({"units": "m", "axes": "IFC Z-up", "algorithm": "exterior-3d",
                    "inputTriangles": len(indices), "gapTolerance": gap, "sealOpenings": seal, "allowWrap": allow_wrap,
                    "filterDetails": filter_details,
                    **source, "elapsedSeconds": round(time.monotonic() - budget.started, 3), "warnings": warnings})
    return {"version": 1, "positions": vertices.ravel().tolist(), "indices": faces.ravel().tolist(),
            "origin": origin, "diagnostics": summary}
