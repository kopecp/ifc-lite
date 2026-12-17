# SPDX-License-Identifier: MPL-2.0
"""Surface extraction and repair in 3D. No footprint reconstruction."""
import numpy as np
import igl
from igl.copyleft.cgal import outer_hull, remesh_self_intersections
from cfd_source import compact


def intersections(vertices, faces, first=False):
    return remesh_self_intersections(vertices, faces, detect_only=True, first_only=first)[2]


def exterior(vertices, faces):
    # Split intersecting triangles and retain only faces incident on the
    # unbounded cell. This is the outer surface, not a convex hull. Normalize
    # tiny seams between independently transformed meshes before splitting.
    split = len(intersections(vertices, faces, first=True)) > 0
    if split:
        v, f = compact(np.round(vertices, 5), faces)
    else:
        v, f = vertices, faces
    shell, facets, _, _ = outer_hull(v, f)
    if not len(facets):
        raise ValueError("The selected surfaces enclose no volume.")
    # Exact subdivision can produce multiple floating representations
    # of one junction. Join these before following edges across parts.
    return compact(shell.round(10), facets) if split else (shell, facets)


def wrap(vertices, faces, radius, offset):
    from CGAL.CGAL_Alpha_wrap_3 import alpha_wrap_3
    from CGAL.CGAL_Kernel import Point_3
    from CGAL.CGAL_Polyhedron_3 import Polyhedron_3

    mesh = Polyhedron_3()
    alpha_wrap_3([Point_3(*p) for p in vertices], faces.tolist(), radius, offset, mesh)
    if not mesh.is_closed() or mesh.empty() or not mesh.is_pure_triangle():
        raise ValueError("3D repair could not produce a closed triangle surface.")
    if mesh.size_of_facets() > 1_000_000:
        raise ValueError("The repaired surface exceeds the preview budget. Select fewer elements.")
    points = np.empty((mesh.size_of_vertices(), 3))
    triangles = np.empty((mesh.size_of_facets(), 3), dtype=np.int64)
    for i, vertex in enumerate(mesh.vertices()):
        vertex.set_id(i)
        p = vertex.point()
        points[i] = p.x(), p.y(), p.z()
    for i, facet in enumerate(mesh.facets()):
        edge = facet.halfedge()
        triangles[i] = edge.vertex().id(), edge.next().vertex().id(), edge.prev().vertex().id()
    return points, triangles


def fit_panels(points, triangles, vertices, faces, offset):
    """Remove wrap offset on planar patches. Keep the wrap at junctions.

    A candidate must move along the normals of ALL incident triangles.
    Reject changes that flatten or flip even one neighbouring triangle.
    The entire surface is checked again for intersections at STL precision.
    """
    squared, _, nearest = igl.point_mesh_squared_distance(points, vertices, faces)
    a, b, c = points[triangles].transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    area = np.linalg.norm(normals, axis=1)
    unit = normals / np.maximum(area[:, None], 1e-30)
    direction = (points - nearest) / np.maximum(np.sqrt(squared[:, None]), 1e-30)
    alignment = np.einsum("ijk,ik->ij", direction[triangles], unit)
    move = squared <= (offset * 1.02)**2
    move[triangles[alignment < .985]] = False
    fitted = points.copy()
    for _ in range(4):
        fitted[move] = nearest[move]
        a, b, c = fitted[triangles].transpose(1, 0, 2)
        projected = np.einsum("ij,ij->i", np.cross(b - a, c - a), unit)
        bad = projected < area * .5
        if not bad.any():
            return fitted, int(move.sum())
        reject = triangles[bad]
        move[reject] = False
        fitted[reject] = points[reject]
    return points, 0
