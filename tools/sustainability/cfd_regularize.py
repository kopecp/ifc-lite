# SPDX-License-Identifier: MPL-2.0
"""Check oriented vertex links independently of edge incidence."""


def nonmanifold_vertices(faces):
    links = {}
    bad = set()
    for face in faces:
        a, b, c = map(int, face)
        for vertex, start, end in ((a, b, c), (b, c, a), (c, a, b)):
            ring = links.setdefault(vertex, {})
            if start in ring and ring[start] != end:
                bad.add(vertex)
            ring[start] = end
    for vertex, ring in links.items():
        start = next(iter(ring))
        seen = set()
        cursor = start
        # A manifold vertex has one closed cycle, not two disjoint bowtie fans.
        while cursor not in seen and cursor in ring and len(seen) <= len(ring):
            seen.add(cursor)
            cursor = ring[cursor]
        if cursor != start or len(seen) != len(ring):
            bad.add(vertex)
    return sorted(bad)
