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
from cfd_exterior import exterior, exposed, intersections, split_contacts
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


def check_surface(vertices, faces):
    report = mesh_diagnostics(vertices, faces)
    a, b, c = vertices[faces].transpose(1, 0, 2)
    valid = np.any(np.cross(b - a, c - a) != 0, axis=1)
    report["selfIntersections"] = len(intersections(vertices, faces[valid])) if valid.any() else 0
    report["watertight"] = report["volume"] > 0 and not any(report[k] for k in (
        "selfIntersections", "boundaryEdges", "nonManifoldEdges", "nonManifoldVertices",
        "orientationErrors", "degenerateTriangles"))
    return report


def checked(points, faces, *, direct=False):
    # The editable geometry stays in source precision. Test the separate STL
    # representation only when the mesh is otherwise ready for export.
    rounded = points.astype(np.float32).astype(np.float64)
    collapsed = 0
    if direct:
        # Exact cutting can leave a zero-length edge at STL precision. Use
        # one of the source coordinates, never a new rounded point.
        _, first, remap = np.unique(rounded, axis=0, return_index=True, return_inverse=True)
        if len(first) < len(points):
            welded = remap[faces]
            keep = np.all(np.diff(np.sort(welded, axis=1)) != 0, axis=1)
            if not keep.all() and len(np.unique(welded[keep])) == len(first):
                collapsed = int((~keep).sum())
                points, rounded, faces = points[first], rounded[first], welded[keep]
    report = check_surface(points, faces)
    report["collapsedAtStlPrecision"] = collapsed
    report["stlPrecisionError"] = False
    if report["watertight"] and not np.array_equal(points, rounded):
        exported, remap = np.unique(rounded, axis=0, return_inverse=True)
        if not check_surface(exported, remap[faces])["watertight"]:
            report["watertight"] = False
            report["stlPrecisionError"] = True
    return points, faces, report


DIRECT_LIMIT = 25_000


def has_free_edges(faces):
    edges = np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1)
    _, counts = np.unique(edges, axis=0, return_counts=True)
    return bool(np.any(counts == 1))


def open_surface(vertices, faces):
    if not has_free_edges(faces):
        return False
    # A cap can meet the middle of a longer edge. Only count these
    # T-junctions as gaps if they remain after the edges are split.
    if not len(intersections(vertices, faces, first=True)):
        return True
    _, conforming = split_contacts(vertices, faces)
    return has_free_edges(conforming)


def result(surface, triangles, origin, metadata, budget):
    vertices, faces, report = checked(surface, triangles, direct=metadata["extraction"] == "source-faces")
    warnings = [w for w in metadata.get("warnings", []) if w != VALIDATION_WARNING]
    if not report["watertight"]:
        warnings.append(VALIDATION_WARNING)
    budget.check()
    return {"version": 1, "positions": vertices.ravel().tolist(), "indices": faces.ravel().tolist(),
            "origin": origin, "diagnostics": {**metadata, **report,
                "elapsedSeconds": round(time.monotonic() - budget.started, 3), "warnings": warnings}}


def clean(payload):
    """Refine the current editable preview, including its accepted patches."""
    vertices, faces, _, origin, _, _ = validated(payload)
    previous = payload.get("diagnostics")
    if not isinstance(previous, dict) or previous.get("extraction") not in (
            "exposed-components", "exposed-panels", "source-faces", "split-faces"):
        raise ValueError("Select an exterior preview to clean.")
    if previous["extraction"] in ("source-faces", "split-faces") and (
            previous.get("manualRepairs", 0) <= previous.get("cleanedAtRepair", 0)):
        raise ValueError("The exterior has already been extracted.")
    budget = Budget()
    if previous["extraction"] == "exposed-components":
        surface, triangles, info = exposed(vertices, faces, budget, panels=True)
        info["occludedTriangles"] += previous.get("occludedTriangles", 0)
    elif previous["extraction"] in ("exposed-panels", "split-faces") or previous.get("boundaryEdges"):
        surface, triangles = split_contacts(vertices, faces)
        info = {"extraction": "split-faces"}
    else:
        surface, triangles = exterior(vertices, faces)
        info = {"extraction": "source-faces"}
    return result(surface, triangles, origin, {**previous, **info,
                  "cleanedAtRepair": previous.get("manualRepairs", 0)}, budget)


def build(payload):
    positions, indices, gap, origin, parts, seal = validated(payload)
    budget = Budget()
    filter_details = payload.get("filterDetails", True)
    if type(filter_details) is not bool:
        raise ValueError("filterDetails must be boolean.")
    v, f, source = prepare(positions, indices, parts, gap, seal, budget, filter_details)
    if np.linalg.matrix_rank(v - v[0]) < 3:
        raise ValueError("The selected surfaces enclose no volume. Include the building sides, top and bottom.")
    # Open sheets can lose visible fragments if classified as closed cells,
    # even with only two crossing triangles. Keep them editable first.
    by_component = len(f) > DIRECT_LIMIT or open_surface(v, f)
    surface, triangles = (v, f) if by_component else exterior(v, f)
    patches = through_caps(surface, triangles, gap, budget)
    if patches:
        source["patchedHoles"] += len(patches)
        surface, triangles = compact(surface, np.vstack([triangles, *patches]))
        if not by_component:
            surface, triangles = exterior(surface, triangles)
    if by_component:
        surface, triangles, info = exposed(surface, triangles, budget)
    else:
        info = {"extraction": "source-faces"}
    warnings = []
    if source["excludedTriangles"]:
        warnings.append("Detail filtering omitted some classes. Review excluded triangles or turn off the detail filter.")
    unmatched = source["linkedOpenings"] - source["sealedOpenings"]
    if unmatched:
        warnings.append(f"{unmatched} linked windows or doors could not be matched to a rim. Their meshes were retained.")
    return result(surface, triangles, origin, {
        "units": "m", "axes": "IFC Z-up", "algorithm": "exterior-3d",
        "inputTriangles": len(indices), "gapTolerance": gap, "sealOpenings": seal,
        "filterDetails": filter_details, **source, **info, "warnings": warnings}, budget)
