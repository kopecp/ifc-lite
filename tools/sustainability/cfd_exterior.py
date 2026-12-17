# SPDX-License-Identifier: MPL-2.0
"""Extract exterior faces without reconstructing the geometry."""
import numpy as np
from igl.copyleft.cgal import outer_hull, remesh_self_intersections
from igl.embree import line_mesh_intersection
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from cfd_source import compact


def intersections(vertices, faces, first=False):
    return remesh_self_intersections(vertices, faces, detect_only=True, first_only=first)[2]


def split_contacts(vertices, faces):
    """Split an open sheet at its contacts without classifying a solid.

    An open facade need not bound a cell. Dropping every fragment which
    fails an outer-hull test here can silently remove most of a building.
    """
    points, triangles, _, parents, _ = remesh_self_intersections(vertices, faces, stitch_all=True)
    if not len(triangles) or len(np.unique(parents)) != len(faces):
        raise ValueError("Splitting intersections lost source faces. The previous mesh is unchanged.")
    return compact(points, triangles)


def exterior(vertices, faces):
    # The boundary of the unbounded cell may turn corners or enter a
    # courtyard. Subdivision introduces points only on the source triangles.
    if len(intersections(vertices, faces, first=True)):
        # Independent IFC placements can leave micrometre seams at contacts.
        # Resolve the arrangement on a temporary 10 µm grid only. Map its
        # endpoints back to source coordinates before returning the mesh.
        working, cuts = compact(vertices.round(5), faces)
        shell, facets, _, _ = outer_hull(working, cuts)
        distance, nearest = cKDTree(vertices).query(shell)
        matches = distance <= 9e-6
        shell[matches] = vertices[nearest[matches]]
    else:
        shell, facets, _, _ = outer_hull(vertices, faces)
    if not len(facets):
        raise ValueError("The selected surfaces enclose no volume.")
    # Different intersection paths may produce sub-nanometre variations
    # at a single junction. Keep a real coordinate from that junction.
    _, first, remap = np.unique(shell.round(10), axis=0, return_index=True, return_inverse=True)
    return compact(shell[first], remap[facets])


def groups(faces, normals=None):
    """Grow over unambiguous edges. A cap at a three-face rim must not
    propagate visibility into the original reveal behind that cap."""
    edges = np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1)
    keys = edges[:, 0].astype(np.int64) * (int(edges.max()) + 1) + edges[:, 1]
    order = np.argsort(keys)
    boundaries = np.flatnonzero(np.r_[True, np.diff(keys[order]) != 0, True])
    starts = boundaries[:-1][np.diff(boundaries) == 2]
    i, j = (order[starts[:, None] + [0, 1]] // 3).T
    if normals is not None:
        # Keep a whole panel even if only a corner or a thin strip is visible.
        same = np.abs(np.einsum("ij,ij->i", normals[i], normals[j])) > .9999
        i, j = i[same], j[same]
    graph = coo_matrix((np.ones(len(i)), (i, j)), shape=(len(faces), len(faces)))
    return connected_components(graph, directed=False)


def directions():
    for axis in np.eye(3):
        yield axis
        yield -axis
    for x in (-1., 1.):
        for y in (-1., 1.):
            for z in (-1., 1.):
                yield np.array([x, y, z]) / np.sqrt(3.)


def probes(vertices, faces, normals, budget):
    """Sample from outside the entire model, independently of the camera.

    Rays classify source faces. Neither the sampling planes nor their cells
    contribute a single coordinate to the result.
    """
    visible = np.zeros(len(faces), dtype=bool)
    low, high = vertices.min(axis=0), vertices.max(axis=0)
    centre = (low + high) / 2
    distance = np.linalg.norm(high - low) * 1.01
    faces = faces.astype(np.int64, copy=False)

    def shoot(origins, rays):
        budget.check(len(origins))
        # libigl's native ray projector expects dense rows, including when
        # every direction is identical (a zero-stride view is unsafe).
        hit = line_mesh_intersection(np.ascontiguousarray(origins), np.ascontiguousarray(rays),
                                     vertices, faces)[:, 0].astype(np.int64)
        visible[hit[hit >= 0]] = True

    # A thin, inclined fin may fall between every grid sample. Aim at each
    # triangle from both sides, regardless of winding or projected area.
    centres = vertices[faces].mean(axis=1)
    for start in range(0, len(faces), 500_000):
        part = slice(start, start + 500_000)
        for rays in (normals[part], -normals[part]):
            shoot(centres[part] - rays * distance, rays)

    # A centroid can itself be behind another part. Probe independent
    # parallel views from the six sides and eight corners of the bounds.
    for direction in directions():
        u = np.cross(np.eye(3)[np.argmin(np.abs(direction))], direction)
        u /= np.linalg.norm(u)
        basis = np.stack((u, np.cross(direction, u)))
        extent = np.abs(basis) @ (high - low)
        cardinal = np.count_nonzero(direction) == 1
        limit = 750_000 if cardinal else 160_000
        pitch = max(.04 if cardinal else .15, np.sqrt(np.prod(extent) / limit))
        nx, ny = np.clip(np.ceil(extent / pitch), 1, 4096).astype(int)
        x = ((np.arange(nx) + .5) / nx - .5) * extent[0]
        y = ((np.arange(ny) + .5) / ny - .5) * extent[1]
        plane = (centre - distance * direction + x[:, None] * basis[0])[None, :, :]
        origins = (plane + y[:, None, None] * basis[1]).reshape(-1, 3)
        if cardinal:
            # Narrow slits can expose a sliver of a second component behind
            # a panel. A ray through the centre of either face can find it.
            origins = np.vstack((origins, centres - distance * direction))
        shoot(origins, np.broadcast_to(direction, origins.shape))
    if not visible.any():
        raise ValueError("No exterior face could be identified. No substitute geometry was generated.")
    return visible


def exposed(vertices, faces, budget, *, panels=False):
    """Retain original, edge-connected pieces or, on request, flat patches."""
    a, b, c = vertices[faces].transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    normals /= np.maximum(np.linalg.norm(normals, axis=1)[:, None], 1e-30)
    visible = probes(vertices, faces, normals, budget)
    count, labels = groups(faces, normals if panels else None)
    kept = np.bincount(labels[visible], minlength=count) > 0
    selected = faces[kept[labels]]
    used, remap = np.unique(selected, return_inverse=True)
    budget.check()
    return vertices[used], remap.reshape(-1, 3), {
        "extraction": "exposed-panels" if panels else "exposed-components",
        "visibilityHits": int(visible.sum()), "occludedTriangles": len(faces) - len(selected),
    }
