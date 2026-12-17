# External CFD obstacle shell

The CFD tab builds a local, read-only obstacle preview from selected loaded models. Source geometry comes from the existing IFC Lite export collector, including placed GPU instances and CPU readback. The visible-only option uses the shared export visibility resolver. Federation placement is applied once. Changes to source geometry, placement or visibility invalidate the preview. Neither source models nor collaborative documents are changed.

Start the local analysis service with `scripts/local-viewer.ps1 -Mode analysis`. Install its pinned dependencies from `tools/sustainability/requirements.txt` in the isolated `.venv-sustainability` environment. Inference services, remote storage and external geometry uploads are not involved.

The voxel implementation and marching-cubes dependency have been removed. The current algorithm constructs a planar vertical envelope. It operates on the original mesh planes through Shapely/GEOS and NumPy. IFC parsing and source tessellation remain owned by the canonical IFC Lite geometry pipeline. This adapter does not introduce another IFC loader or replace the Rust CSG kernel.

## Geometry and controls

`detailTolerance` is a metric outline simplification tolerance. Its default is 0.05 m and its supported range is 0.001 to 2 m. Coplanar groups are clustered within a fraction of that tolerance. Projected plane regions smaller than its square are omitted and counted. Roof planes retain their source slopes when their regions survive simplification. Vertical interfaces between upper and lower surfaces form straight facade faces.

`gapTolerance` is the full width of a coplanar gap to patch. Its default is 0.10 m and its supported range is 0 to 2 m. Positive and negative buffers use mitre joins to preserve straight corners. The parameter is independent of output tessellation density.

`preserveCourtyards` defaults to true. Holes in projected surfaces remain open. Disabling it fills those holes. Slabs or terrain already spanning an opening can still define a lower surface there, so inspect the actual source geometry and preview.

The shell fills the interval between the lowest and highest retained surfaces at each XY location. This removes rooms, internal floors and enclosed building material interfaces. It preserves stepped roofs, terraces and exposed undersides where no lower selected object lies underneath. It can fill an underpass when another selected solid lies below the bridge at the same XY position. It is not a general three-dimensional union for arbitrary stacked, intersecting or folded solids.

Facade windows and doors are closed into the obstacle envelope. Openings intended to carry simulated airflow need a different preparation workflow. Strongly overhanging or near-vertical curved surfaces require careful review because the method constructs a vertical envelope.

## Input classification and bounded detail

The default excludes furniture, distribution services, flow elements, annotations, fasteners, railings, transport elements, stairs and members. It keeps architectural walls, roofs, slabs, doors, windows, columns, coverings, plates, beams and site geometry when present. A proxy is omitted if its largest extent is below 3 m, its smaller XY extent is below 0.2 m, or its projected bounding-box area is below 1 square metre. Large proxies remain eligible, allowing buildings represented without detailed IFC classification. The diagnostic report lists excluded triangle counts by exact IFC class.

All selected source triangles reach the analysis adapter. There is no 250,000-triangle input limit. The adapter first proves some small triangles internal by checking that original surfaces cover their entire XY bounding box both above and below. An auxiliary XY index accelerates this proof without defining any output vertex. Unproven triangles remain included. The report records the measured `provenInteriorTriangles` count.

By default, above 2,000 surviving source-plane groups, the adapter raises the minimum projected area to at least 1 m². Clear **Automatic area filter** to choose a custom `minimumPlaneArea` in m². Zero disables this extra filter. The square of the metric outline tolerance still applies. The threshold is evaluated per group of coplanar faces. Check small parapets, roof details and narrow facade features. The report records the effective `minimumPlaneArea`, `automaticPlaneArea`, `omittedSmallPlanes` and `omittedSmallPlaneProjectedArea`.

The service accepts up to 512 MiB of binary CFD input, limits planar work to two million counted operations and 150 seconds, and interrupts the worker after 180 seconds. Exceeding a budget rejects the job without a partial-success result. Cancellation terminates the worker process. Local computation does not continue after a client cancels its request.

## Topology and repairs

Upper and lower planar diagrams are noded together before constrained triangulation. Shared vertical edges include all incident height levels, including terrace junctions. Plane-height crossings are split along their original edges.

Edge-only or point-only contacts receive local planar patches. When a defect belongs to a long microscopic crack, its patch follows the paired adjacent face tips to avoid repeatedly moving the crack endpoint. Up to six repair passes are allowed. The report records patched edge and vertex counts, cumulative patch areas per pass and actual patch half-widths. These local roof and facade changes must be reviewed in the preview.

Final validation uses coordinates after the same Float32 round trip as binary STL. It checks edge incidence, opposing edge orientation, a single closed link cycle at every vertex, zero collinear triangles, connected surface components and positive signed volume. A bowtie vertex fails even when every edge has two faces. A failed result cannot be exported.

Self-intersection testing remains unperformed and is explicitly reported as `not_checked`. Passing manifold checks establishes mesh topology, not suitability for a particular mesher or proof of an exact building envelope. Flow-domain generation, volume meshing and solver configuration remain external tasks.

## Transport and coordinates

The local `/v1/cfd` route receives `application/octet-stream`. The binary header begins with `IFCCFD2` followed by a zero byte, a little-endian uint32 JSON-header length at byte 8, and JSON metadata at byte 16. The array section is padded to an eight-byte boundary. Float64 position values precede Uint32 indices. Metadata includes `positionValues`, `indexValues`, version 1 options, source descriptions and per-element triangle ranges with exact IFC classes.

Coordinates are rebased metres with IFC Z-up axes. Binary STL stores these local coordinates. STL contains no unit or georeferencing metadata, so the accompanying JSON report records the origin and displayed source placements. Adding the report's origin restores the displayed federation coordinates. This does not claim reconstruction of an external map CRS.

## Evidence and tests

Run backend invariants with the isolated interpreter.

```powershell
& .venv-sustainability/Scripts/python.exe -m unittest discover -s tools/sustainability -p test_cfd.py -v
```

The suite covers exact box planes and volume, federated overlap, separate buildings, an enclosed room, courtyards, bounded gap closing, terraces, a sloping roof, a cantilever, inputs above 250,000 triangles, binary framing, georeferenced rebasing, invalid inputs, bowtie vertices and local repair of checkerboard roof steps. Viewer tests additionally cover source selection, visibility, placement, staleness and serialization. Root Turbo runs those TypeScript tests.

The complete local Snowdon Towers Architectural IFC was loaded through the viewer's canonical path and collected without source sampling. The captured source contained 2,429,610 triangles and 20,830 mesh parts. A default-parameter backend run used the documented 1 square metre complex-input threshold. Browser acceptance and current exported topology diagnostics are recorded by `tests/e2e/sustainability-cfd.e2e.spec.ts`. Private source files, captures and generated meshes stay untracked.

## Research references

[CGAL's 3D envelope manual](https://doc.cgal.org/latest/Envelope_3/index.html) defines upper and lower envelopes as planar subdivisions induced by source surfaces. It informed the mathematical model. CGAL is not a runtime dependency here.

[Shapely buffer](https://shapely.readthedocs.io/en/2.1.2/reference/shapely.buffer.html), [union](https://shapely.readthedocs.io/en/2.1.2/reference/shapely.union_all.html) and [constrained triangulation](https://shapely.readthedocs.io/en/2.1.2/reference/shapely.constrained_delaunay_triangles.html) document the actual geometry operations. Coverage union is an acceleration for non-overlapping tessellations. Remaining polygon domains are genuinely unioned, with ordinary union used for non-coverage input.

[exterior-shell](https://github.com/Asem-D/exterior-shell) offers IFC element classification, stripped IFC and GIS footprints under MIT licensing. Its optional AI classification calls an external model. We did not import its parser or AI path, and its outputs do not establish CFD watertightness.

[TU Delft's IfcEnvelopeExtractor](https://github.com/tudelft3d/IFC_BuildingEnvExtractor) offers multiple building-envelope levels of detail, including roof structures and overhangs. It is a useful reference for future sectional and more general three-dimensional extraction. Adopting it would add its own IFC/geometry stack and require review of its LGPL/GPL components. Neither its binaries nor code are included in this adapter.
