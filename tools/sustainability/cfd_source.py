# SPDX-License-Identifier: MPL-2.0
"""Select architectural surfaces and prepare local repairs on the source mesh."""
from collections import Counter, defaultdict
import time
import numpy as np
from cfd_patches import FILLINGS, host_caps, boundary_caps

EXCLUDED = ("IfcFurnishing", "IfcFurniture", "IfcFlow", "IfcDistribution", "IfcAnnotation",
            "IfcFastener", "IfcRailing", "IfcTransport", "IfcStair", "IfcMember")


class Budget:
    def __init__(self):
        self.started = time.monotonic()
        self.work = 0

    def check(self, work=1):
        self.work += work
        if self.work > 50_000_000 or time.monotonic() - self.started > 330:
            raise ValueError("CFD repair budget exceeded. Select fewer elements. No partial shell was returned.")


def compact(vertices, faces):
    # Weld equal positions (including duplicates across material boundaries)
    # without quantizing the source. Never discard a face by slope or plan area.
    vertices, remap = np.unique(vertices[faces.reshape(-1)], axis=0, return_inverse=True)
    faces = remap.reshape(-1, 3)
    first = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)[1]
    faces = faces[first]
    a, b, c = vertices[faces].transpose(1, 0, 2)
    faces = faces[np.any(np.cross(b - a, c - a) != 0, axis=1)]
    if not len(faces):
        raise ValueError("No non-degenerate triangles remain in the selected geometry.")
    used, remap = np.unique(faces, return_inverse=True)
    return vertices[used], remap.reshape(-1, 3)


def prepare(vertices, faces, parts, gap, seal, budget):
    selected = np.ones(len(faces), dtype=bool)
    by_element, links = defaultdict(list), defaultdict(set)
    # A model assembled from proxies may have no architectural labels.
    # Never discard such a facade just because the panels are small.
    has_structure = any(p["triangleCount"] and p["ifcType"].startswith(
        ("IfcWall", "IfcRoof", "IfcSlab", "IfcCurtainWall")) for p in parts)
    excluded = Counter()
    for part in parts:
        budget.check()
        first, count = part["firstTriangle"], part["triangleCount"]
        if not count:
            continue
        indices = slice(first, first + count)
        kind, eid = part["ifcType"], part.get("elementId")
        skip = kind.startswith(EXCLUDED)
        if has_structure and kind == "IfcBuildingElementProxy":
            extent = np.ptp(vertices[faces[indices]].reshape(-1, 3), axis=0)
            skip = extent.max() < 3 or min(extent[:2]) < .2 or np.prod(extent[:2]) < 1
        if skip:
            selected[indices] = False
            excluded[kind] += count
        elif eid is not None:
            by_element[eid].append(indices)
            if seal and kind in FILLINGS and "hostElementId" in part:
                links[part["hostElementId"]].add(eid)

    def geometry(eid):
        return np.vstack([faces[s] for s in by_element[eid]])

    sealed, additions = set(), []
    for host, related in sorted(links.items()):
        if host not in by_element:
            continue
        fillings = {e: vertices[np.unique(geometry(e))] for e in related}
        caps, matched = host_caps(vertices, geometry(host), fillings, budget)
        additions.extend(caps)
        sealed.update(matched)
    # Remove frames, panes and hardware only when we can cap a matching
    # opening. Standalone glazing and unrecognized infills remain obstacles.
    for eid in sealed:
        for indices in by_element[eid]:
            selected[indices] = False
    retained = faces[selected]
    if not len(retained):
        raise ValueError("The selected scope does not contain any architectural surfaces.")
    if additions:
        retained = np.vstack((retained, additions))
    v, f = compact(vertices, retained)
    caps = boundary_caps(v, f, gap)
    if caps:
        v, f = compact(v, np.vstack([f, *caps]))
    budget.check()
    return v, f, {"excludedClasses": dict(excluded), "excludedTriangles": sum(excluded.values()),
                  "sealedOpenings": len(sealed), "linkedOpenings": sum(map(len, links.values())),
                  "patchedHoles": len(caps), "openingPatchTriangles": len(additions),
                  "preparedTriangles": len(f)}
