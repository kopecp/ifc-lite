# SPDX-License-Identifier: MPL-2.0
"""Read-only planar CFD envelope from canonical IFC Lite triangle meshes."""
import json
import math
import struct
import time
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from cfd_planes import Budget, source_planes, envelope, polygons
from cfd_mesh import diagram_cells, build_mesh
from cfd_regularize import regularize, nonmanifold_vertices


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
    detail, gap = payload.get("detailTolerance", .05), payload.get("gapTolerance", .1)
    for name, value in (("detailTolerance", detail), ("gapTolerance", gap)):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f"{name} must be finite.")
    if not .001 <= detail <= 2 or not 0 <= gap <= 2:
        raise ValueError("Detail tolerance must be 0.001–2 m and gap tolerance 0–2 m.")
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
    for part in parts:
        if not isinstance(part, dict) or not isinstance(part.get("ifcType"), str):
            raise ValueError("Invalid CFD element class.")
        a, b = part.get("firstTriangle"), part.get("triangleCount")
        if type(a) is not int or type(b) is not int or min(a, b) < 0 or a + b > len(indices) // 3:
            raise ValueError("Invalid CFD element triangle range.")
    courtyard = payload.get("preserveCourtyards", True)
    if type(courtyard) is not bool:
        raise ValueError("preserveCourtyards must be boolean.")
    return positions, indices.reshape(-1, 3), detail, gap, origin, parts, courtyard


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


def build(payload):
    positions, indices, detail, gap, origin, parts, courtyard = validated(payload)
    automatic = "minimumPlaneArea" not in payload
    requested_area = payload.get("minimumPlaneArea", 0)
    if type(requested_area) not in (int, float) or not math.isfinite(requested_area) or requested_area < 0:
        raise ValueError("Minimum projected area must be a non-negative number of square metres.")
    budget = Budget()
    planes, rejection = source_planes(positions, indices, parts, detail, gap, budget)
    minimum_area = max(detail * detail, 1. if automatic and len(planes) > 2000 else requested_area)
    omitted = [p for p in planes if p[0].area < minimum_area]
    planes = [p for p in planes if p[0].area >= minimum_area]
    if not planes:
        raise ValueError("No planes survived. Reduce the minimum projected area or the outline tolerance.")
    if not courtyard:
        from shapely import Polygon, union_all
        planes = [(union_all([Polygon(p.exterior) for p in polygons(region)]), coeff) for region, coeff in planes]
    top = envelope(planes, True, budget)
    bottom = envelope(planes, False, budget)
    cells = diagram_cells(top, bottom, budget)
    vertices, faces = build_mesh(cells, budget, detail)
    vertices = vertices.astype(np.float32).astype(np.float64)
    summary = mesh_diagnostics(vertices, faces)
    repairs = []
    for attempt in range(6):
        if not (summary["boundaryEdges"] or summary["nonManifoldEdges"] or summary["orientationErrors"] or summary["nonManifoldVertices"]):
            break
        top, bottom, repair = regularize(top, bottom, vertices, faces, detail * (attempt + 1), budget)
        repairs.append(repair)
        cells = diagram_cells(top, bottom, budget)
        vertices, faces = build_mesh(cells, budget, detail)
        vertices = vertices.astype(np.float32).astype(np.float64)
        summary = mesh_diagnostics(vertices, faces)
    watertight = (not (summary["boundaryEdges"] or summary["nonManifoldEdges"] or summary["orientationErrors"]
                      or summary["degenerateTriangles"] or summary["nonManifoldVertices"]) and summary["volume"] > 0)
    warnings = ["Planar vertical envelope fills the interval between the upper and lower surfaces at each XY location. Separate stacked volumes and underpasses below a second volume require review.",
        "Window and facade openings inside the envelope are closed. Curved surfaces use retained source planes. Review curved and steep details after simplification.",
        "Self-intersections were not independently tested. Validate the exported surface in the downstream mesher."]
    if rejection["excludedTriangles"]:
        warnings.append(f"Default envelope classes excluded {rejection['excludedTriangles']:,} detail triangles. The report lists each IFC class. Small proxies under 3 m or with less than 1 square metre plan area are excluded.")
    if gap:
        warnings.append(f"Coplanar gaps up to {gap:.3f} m are patched with straight mitre joins. Review narrow passages.")
    if repairs:
        width = max(r["patchHalfWidth"] for r in repairs)
        warnings.append(f"Edge-only contacts required {len(repairs)} local planar repair passes. Maximum patch half-width was {width:.4f} m. Review the repaired roof and facade junctions.")
    if not watertight:
        warnings.append("Surface validation failed. Export is disabled for this result.")
    if omitted:
        warnings.insert(0, f"The {minimum_area:g} m² projected area filter omitted {len(omitted):,} smaller plane groups. Check parapets, roof details and narrow facade features. Reduce the minimum projected area to retain more detail.")
    summary.update({"units": "m", "axes": "IFC Z-up", "algorithm": "planar-envelope",
        "detailTolerance": detail, "gapTolerance": gap, "inputTriangles": len(indices),
        "sourcePlanes": len(planes), "sectionCount": len(cells), **rejection,
        "reconstructedFaces": len(faces), "elapsedSeconds": round(time.monotonic() - budget.started, 3),
        "repairs": repairs,
        "minimumPlaneArea": minimum_area, "automaticPlaneArea": automatic, "omittedSmallPlanes": len(omitted),
        "omittedSmallPlaneProjectedArea": float(sum(p[0].area for p in omitted)),
        "watertight": watertight, "selfIntersections": "not_checked", "warnings": warnings})
    return {"version": 1, "positions": vertices.ravel().tolist(), "indices": faces.ravel().tolist(),
            "origin": origin, "diagnostics": summary}
