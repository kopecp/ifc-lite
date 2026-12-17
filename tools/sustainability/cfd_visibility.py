# SPDX-License-Identifier: MPL-2.0
"""Conservative interior rejection, independent of output tessellation."""
import numpy as np


def interior_triangles(triangles, normals, budget):
    """Reject only bounding boxes covered above AND below by source faces.

    The auxiliary XY bins accelerate visibility proofs. They never define an
    output vertex. Each bin is accepted only when all four corners lie in one
    original triangle, so an uncovered sliver cannot become a false occluder.
    """
    lo, hi = triangles.min(axis=1), triangles.max(axis=1)
    origin = lo[:, :2].min(axis=0)
    extent = hi[:, :2].max(axis=0) - origin
    cell = max(1., float(extent.max()) / 128)
    shape = np.ceil(extent / cell).astype(int) + 1
    above = np.full(shape, -np.inf)
    below = np.full(shape, np.inf)
    candidates = np.flatnonzero(np.abs(normals[:, 2]) > cell * cell * 4)
    visits = 0
    for i in candidates:
        a = np.floor((lo[i, :2] - origin) / cell).astype(int)
        b = np.floor((hi[i, :2] - origin) / cell).astype(int)
        visits += int(np.prod(b - a + 1))
        if visits > 4_000_000:
            break  # Only an acceleration. Unproven triangles remain included.
        budget.check()
        x, y = np.meshgrid(np.arange(a[0], b[0] + 1), np.arange(a[1], b[1] + 1), indexing="ij")
        bins = np.column_stack((x.ravel(), y.ravel()))
        corners = origin + (bins[:, None, :] + np.array([[0, 0], [1, 0], [1, 1], [0, 1]])) * cell
        points = triangles[i, :, :2]
        cross = []
        for p, q in zip(points, np.roll(points, -1, axis=0)):
            cross.append((q[0] - p[0]) * (corners[:, :, 1] - p[1]) - (q[1] - p[1]) * (corners[:, :, 0] - p[0]))
        crosses = np.stack(cross)
        valid = np.all(crosses >= 1e-8, axis=(0, 2)) | np.all(crosses <= -1e-8, axis=(0, 2))
        if not valid.any():
            continue
        bins, corners = bins[valid], corners[valid]
        coeff = -normals[i, :2] / normals[i, 2]
        height = np.einsum("ijk,k->ij", corners - triangles[i, 0, :2], coeff) + triangles[i, 0, 2]
        ix, iy = bins.T
        above[ix, iy] = np.maximum(above[ix, iy], height.min(axis=1))
        below[ix, iy] = np.minimum(below[ix, iy], height.max(axis=1))
    a = np.floor((lo[:, :2] - origin) / cell).astype(int)
    b = np.floor((hi[:, :2] - origin) / cell).astype(int)
    hidden = np.all(b - a <= 1, axis=1)
    for x, y in ((a[:, 0], a[:, 1]), (b[:, 0], a[:, 1]), (a[:, 0], b[:, 1]), (b[:, 0], b[:, 1])):
        hidden &= (above[x, y] > hi[:, 2] + 1e-5) & (below[x, y] < lo[:, 2] - 1e-5)
    return hidden
