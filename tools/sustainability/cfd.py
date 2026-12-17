# SPDX-License-Identifier: MPL-2.0
"""Read-only external CFD obstacle shell from canonical IFC Lite triangle meshes."""
import math
import numpy as np
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from skimage.measure import marching_cubes
from cfd_voxels import voxelize

MAX_TRIANGLES = 250_000
MAX_OUTPUT_TRIANGLES = 400_000


def validated(payload):
    if not isinstance(payload, dict) or payload.get("version") != 1:
        raise ValueError("Unsupported CFD input version.")
    cell = payload.get("cellSize")
    closing = payload.get("closingRadius", 0)
    for name, value in (("cellSize", cell), ("closingRadius", closing)):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f"{name} must be finite.")
    if not 0.02 <= cell <= 100 or not 0 <= closing <= cell * 8:
        raise ValueError("Cell size must be 0.02–100 m and closing radius no greater than eight cells.")
    raw_positions, raw_indices = payload.get("positions"), payload.get("indices")
    if not isinstance(raw_positions, list) or not isinstance(raw_indices, list):
        raise ValueError("CFD positions and indices must be arrays.")
    if not raw_positions or len(raw_positions) % 3 or len(raw_positions) > 2_250_000:
        raise ValueError("Invalid or oversized position array.")
    if not raw_indices or len(raw_indices) % 3 or len(raw_indices) > MAX_TRIANGLES * 3:
        raise ValueError(f"Select at most {MAX_TRIANGLES:,} source triangles.")
    positions = np.asarray(raw_positions, dtype=np.float64).reshape(-1, 3)
    indices = np.asarray(raw_indices)
    if not np.isfinite(positions).all() or np.max(np.abs(positions)) > 1e7:
        raise ValueError("Input geometry must have finite rebased coordinates.")
    if indices.dtype.kind not in "iu" or indices.min() < 0 or indices.max() >= len(positions):
        raise ValueError("Triangle indices must address existing vertices.")
    origin = payload.get("origin", [0, 0, 0])
    if not isinstance(origin, list) or len(origin) != 3 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in origin):
        raise ValueError("Origin must contain three finite numbers.")
    return positions, indices.reshape(-1, 3), cell, closing, origin


def mesh_diagnostics(vertices, faces):
    directed = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges, inverse, counts = np.unique(np.sort(directed, axis=1), return_inverse=True, return_counts=True, axis=0)
    directions = np.where(directed[:, 0] < directed[:, 1], 1, -1)
    orientation = np.bincount(inverse, weights=directions, minlength=len(edges))
    a, b, c = vertices[faces[:, 0]], vertices[faces[:, 1]], vertices[faces[:, 2]]
    volume = float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)
    area = float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2)
    graph = coo_matrix((np.ones(len(edges)), (edges[:, 0], edges[:, 1])), shape=(len(vertices), len(vertices))).tocsr()
    components = connected_components(graph, directed=False, return_labels=False)
    return {"boundaryEdges": int(np.count_nonzero(counts == 1)),
            "nonManifoldEdges": int(np.count_nonzero(counts > 2)),
            "orientationErrors": int(np.count_nonzero(orientation)),
            "volume": volume, "area": area, "components": int(components),
            "outputTriangles": len(faces), "outputVertices": len(vertices)}


def build(payload):
    positions, indices, cell, closing, origin = validated(payload)
    occupied, grid_origin, diagnostics = voxelize(positions, indices, cell, closing)
    input_occupied = int(occupied.sum())
    radius = int(math.ceil(closing / cell)) if closing else 0
    if radius:
        # A spherical closing acts on the entire federation once. Applying it
        # per model would preserve gaps between facade and structural sources.
        xyz = np.indices((radius * 2 + 1,) * 3) - radius
        structure = (xyz * xyz).sum(axis=0) <= radius * radius
        if occupied.size * int(structure.sum()) > 250_000_000:
            raise ValueError("Closing work budget exceeded. Reduce closing radius or increase cell size.")
        occupied = ndimage.binary_closing(occupied, structure=structure)
    if not occupied.any():
        raise ValueError("No obstacle remains after closing. Reduce the closing radius.")
    before_fill = int(occupied.sum())
    occupied = ndimage.binary_fill_holes(occupied)
    transitions = sum(int(np.count_nonzero(np.diff(occupied.astype(np.int8), axis=axis))) for axis in range(3))
    if transitions * 4 > MAX_OUTPUT_TRIANGLES:
        raise ValueError("Surface detail budget exceeded. Increase cell size before meshing.")
    vertices, faces, _, _ = marching_cubes(occupied.astype(np.float32), level=0.5,
        spacing=(cell, cell, cell), method="lewiner", allow_degenerate=False)
    if len(faces) > MAX_OUTPUT_TRIANGLES:
        raise ValueError(f"Shell exceeds {MAX_OUTPUT_TRIANGLES:,} triangles. Increase cell size.")
    # Array samples represent voxel centres. Restore their metric frame.
    vertices = vertices.astype(np.float64) + grid_origin + cell * 0.5
    summary = mesh_diagnostics(vertices, faces)
    if summary["volume"] < 0:
        faces = faces[:, [0, 2, 1]]
        summary = mesh_diagnostics(vertices, faces)
    watertight = not (summary["boundaryEdges"] or summary["nonManifoldEdges"] or summary["orientationErrors"])
    warnings = ["Voxelization expands triangle surfaces by up to one cell along each coordinate axis. Check narrow passages and facade details.",
                "Only enclosed cavities are filled. A courtyard or room connected to outside remains open.",
                "Self-intersections were not independently tested. Validate the exported surface in the downstream mesher."]
    if radius:
        warnings.append(f"Closing used radius {radius * cell:.3f} m. Openings and passages at this scale may disappear.")
    if not watertight:
        warnings.append("Edge validation failed. Export is disabled for this result.")
    diagnostics.update(summary)
    diagnostics.update({"units": "m", "axes": "IFC Z-up", "cellSize": cell,
        "closingRadius": radius * cell, "inputTriangles": len(indices),
        "occupiedSurfaceCells": input_occupied, "filledInteriorCells": int(occupied.sum()) - before_fill,
        "watertight": watertight, "selfIntersections": "not_checked", "warnings": warnings})
    return {"version": 1, "positions": vertices.ravel().tolist(), "indices": faces.ravel().tolist(),
            "origin": origin, "diagnostics": diagnostics}
