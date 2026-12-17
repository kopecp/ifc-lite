# SPDX-License-Identifier: MPL-2.0
"""Bounded conservative triangle voxelization, in a rebased metric frame."""
import math
import numpy as np

MAX_CELLS = 4_000_000
MAX_VISITS = 40_000_000
CHUNK = 32_768


def triangle_cells(triangle, lo, hi):
    """Separating-axis triangle/box test. Each candidate cube has side one."""
    dimensions = hi - lo + 1
    count = int(np.prod(dimensions))
    edges = [triangle[1] - triangle[0], triangle[2] - triangle[1], triangle[0] - triangle[2]]
    axes = [np.cross(edges[0], edges[1])]
    for edge in edges:
        axes.extend(np.cross(edge, axis) for axis in np.eye(3))
    for start in range(0, count, CHUNK):
        linear = np.arange(start, min(start + CHUNK, count))
        cells = np.stack(np.unravel_index(linear, tuple(dimensions)), axis=1) + lo
        centres = cells + 0.5
        active = np.ones(len(cells), dtype=bool)
        # Coordinate AABBs and the plane/edge cross-product axes are the full
        # 13-axis test. Contact counts as occupied, avoiding cracks at faces.
        active &= np.all(centres + 0.5 >= triangle.min(axis=0) - 1e-10, axis=1)
        active &= np.all(centres - 0.5 <= triangle.max(axis=0) + 1e-10, axis=1)
        for axis in axes:
            if np.dot(axis, axis) < 1e-20:
                continue
            projection = triangle @ axis
            radius = np.abs(axis).sum() * 0.5
            distance = centres @ axis
            active &= (distance + radius >= projection.min() - 1e-10) & (distance - radius <= projection.max() + 1e-10)
            if not active.any():
                break
        yield cells[active]


def voxelize(positions, indices, cell_size, closing_radius):
    padding = int(math.ceil(closing_radius / cell_size)) + 3
    origin = np.floor(positions.min(axis=0) / cell_size) * cell_size - padding * cell_size
    high = np.ceil(positions.max(axis=0) / cell_size) * cell_size + padding * cell_size
    shape = np.ceil((high - origin) / cell_size).astype(np.int64) + 1
    count = int(np.prod(shape, dtype=object))
    if count > MAX_CELLS:
        recommended = cell_size * (count / MAX_CELLS) ** (1 / 3) * 1.05
        raise ValueError(f"Voxel budget exceeded ({count:,} cells). Increase cell size to about {recommended:.3f} m or select fewer models.")
    grid = np.zeros(tuple(shape), dtype=bool)
    points = (positions - origin) / cell_size
    visits = 0
    degenerate = 0
    for face in indices:
        triangle = points[face]
        normal = np.cross(triangle[1] - triangle[0], triangle[2] - triangle[0])
        if np.dot(normal, normal) < 1e-20:
            degenerate += 1
            continue
        lo = np.maximum(0, np.floor(triangle.min(axis=0) - 0.5).astype(np.int64))
        hi = np.minimum(shape - 1, np.floor(triangle.max(axis=0) + 0.5).astype(np.int64))
        visits += int(np.prod(hi - lo + 1))
        if visits > MAX_VISITS:
            raise ValueError("Triangle voxelization work budget exceeded. Increase cell size or select fewer models.")
        for occupied in triangle_cells(triangle, lo, hi):
            if len(occupied):
                grid[tuple(occupied.T)] = True
    if not grid.any():
        raise ValueError("No non-degenerate triangles remain for shell generation.")
    return grid, origin, {"gridShape": shape.tolist(), "gridCells": count,
                          "triangleCellTests": visits, "degenerateInputTriangles": degenerate}
