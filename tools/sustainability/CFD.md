# External CFD obstacle surfaces

**CFD → External shell** starts with the 3D meshes already loaded by IFC Lite. Select the models under **Included models** and click **Generate preview**. Compare **Shell** and **Original** from the same camera. Turn on **Show source edges** to check the slope of a facade, the underside of an overhang and the edges of a passage. Edits affect only the preview. The IFC, model placement and collaborative document remain unchanged.

On Windows, install the pinned dependencies with `scripts/local-viewer.ps1 -Mode setup-analysis` and start or restart the local worker with `scripts/local-viewer.ps1 -Mode analysis`. The [libigl Python bindings](https://libigl.github.io/libigl-python-bindings/install/) supply both `igl.embree` and `igl.copyleft.cgal`. No separate CGAL wheel is required. The worker also uses Shapely, SciPy and NumPy. It runs locally without AI, a second IFC loader or an intermediate mesh export.

## Choosing the input and automatic repairs

| Setting | Effect |
| --- | --- |
| **Use visible elements and class filters** | Off by default (`visibleOnly`). Visible models start selected. A selected model contributes hidden geometry too, unless you enable this option. |
| **Skip detail classes such as furniture, services, stairs and railings** | On by default (`filterDetails`). This filter runs separately from viewer visibility. Clear it to inspect the contribution of those classes. |
| **Seal IFC windows and doors** | On by default. Replace a geometrically matched infill with patches on its host faces, independently of the size limit. Disable to retain the selected infill meshes. |
| **Maximum hole span (m)** | 0 to 2 m, default 1 m. Measure a planar rim along the longer side of its minimum-area rectangle in the local plane. Zero disables size-based patches. |

Choose a span smaller than important flow paths. To decide which openings to patch yourself, set the span to zero and clear **Seal IFC windows and doors**. A pane of glass can still block flow. An unfilled opening can expose internal rooms.

## Finding and repairing a hole

1. In **Shell**, enable **Repair holes**. Orange marks edges with one incident triangle. Red marks edges shared by three or more triangles. **Find open edges** prioritises planar rims of up to 256 edges by area, skipping obvious filled perimeters. **Select rim** requests a proposal for that whole contour. Other groups, including branching cracks and outer perimeters, follow in order of decreasing 3D length. Use **Next gap** and **Previous gap** to cycle through the groups.
2. Drag to orbit and zoom to check the rim. Click two distinct edges on the same rim in either order. The picker favours visible creases and free edges over nearby triangulation seams. A through-opening in a solid wall may have no orange edges because each rim edge already joins two faces. Pick edges where the wall meets the reveal.
3. Pink marks selected edges and green shows the proposed patch. Check the triangle counts and inspect both sides of the wall. Add more edges, click a selected edge again to remove it or choose **Clear selection** to discard the proposal.
4. Choose **Apply patch** to update the mesh and rerun validation. Continue patching if other defects remain. **Reset view** frames the full preview. **Undo patch** or **Undo cleanup** restores the previous mesh and diagnostics. History holds up to eight undo steps, subject to a budget of 12 million coordinate and index values. **Change settings** discards the preview and history.

The [manual repair worker](cfd_manual.py) uses the current mesh and selected edges. It reuses their original 3D vertices, including those on inclined walls. The automatic span limit does not constrain a manual patch.

| Patch kind | What to expect |
| --- | --- |
| `boundary` | Follow a simple, nearly planar loop of free edges and triangulate the entire loop. |
| `through` | Identify two opposite inner contours and the single strip of reveal faces joining them. Remove that strip and cap both contours to maintain two incident faces per rim edge. A blind recess lacks the second rim. |
| `bridge` | Join one or two unbranched chains of free edges. Two adjacent edges can define a triangle and two opposite edges can define a quadrilateral. **Connect only selected edges** permits a partial patch even when the whole rim could be filled. |
| `sheet` | If the reveal ends at an open edge, a unique inner contour on the selected face can support a draft cap. This leaves the reveal untouched. With **Connect only selected edges** enabled, you can also connect edges already shared by two faces. A sheet can create a third incident face on its perimeter. Inspect red edges and run cleanup before attempting STL export. Further editing may be necessary. |

The distinction between free boundaries and passages follows from edge incidence. [VTK's hole filling reference](https://vtk.org/doc/release/5.10/html/classvtkFillHolesFilter.html) explains why filling an outer boundary can cover the wrong area. The two-stage interaction follows the [MeshLib plan and apply pattern](https://meshlib.io/documentation/Cpp/group__FillHoleGroup.html). Both the proposal and its application run the same checks.

For triangulation the worker projects the rim locally, as in [CGAL's hole filling reference](https://doc.cgal.org/6.2/PMP_Mesh_repair/group__PMP__hole__filling__grp.html). Shapely triangulates the contour and the worker indexes the existing 3D vertices. The maximum distance from the fitted plane is 2 mm. The worker rejects ambiguous connectors, duplicate faces, oversized connections and intersections with the proposed patch. Try picking edges farther apart on the same rim or isolating a smaller area.

## Cleaning the current preview

Apply the current patch or clear the selection first. Both commands operate on the current triangles, including accepted patches. Save an OBJ first if you need a persistent copy of an intermediate mesh.

- **Remove hidden faces** refines a preview made from exposed components. It keeps exposed, nearly planar groups of triangles. Removing hidden panels can reveal open edges.
- **Split intersections** cuts exposed panels and meshes with open edges at their contacts while retaining the resulting fragments. For a closed source-face preview after manual edits, the worker can also remove faces cut off from the outside by new patches. Subdivision can exceed the six-minute job limit. A failed operation leaves the current preview available. After a successful operation, use **Undo cleanup** if a required surface disappeared.

Recheck the free edges and the number of intersecting face pairs after each pass. A sheet on occupied edges, a branching crack or a coincident contact can still leave the mesh invalid.

## How the exterior is selected

The worker retains source planes and triangulates local repairs. For example, the regression fixture has a 4 m long, 0.25 m thick wall leaning by 1.5 m over 3 m between two slabs. The former vertical envelope filled 23.8 m³. The wall and slabs occupy 5.8 m³. Both meshes can be watertight. Tests also measure the area on each inclined plane.

### Collect placed triangles and patch local rims

The viewer's export collector resolves placed instances and reads back released geometry. After a fast reopen, it retrieves cached meshes from the browser's Origin Private File System (OPFS). Edited geometry supersedes the cached parts of that occurrence. Reopen the source file to rebuild an incomplete cache. The collector skips deleted elements, spaces and opening volumes. The optional [detail filter](cfd_source.py) skips class names starting with `IfcFurnishing`, `IfcFurniture`, `IfcFlow`, `IfcDistribution`, `IfcAnnotation`, `IfcFastener`, `IfcRailing`, `IfcTransport` or `IfcStair`. It keeps `IfcMember` and `IfcBuildingElementProxy` regardless of size. Compare **Triangles hidden by viewer filters** with **Excluded detail triangles** and the per-class counts in `excludedClasses`.

An [IfcOpeningElement](https://standards.buildingsmart.org/IFC/RELEASE/IFC4_3/HTML/lexical/IfcOpeningElement.htm) can represent a recess or an opening. For windows and doors the collector follows one unambiguous [IfcRelFillsElement](https://standards.buildingsmart.org/IFC/RELEASE/IFC4_3/HTML/lexical/IfcRelFillsElement.htm) and `IfcRelVoidsElement` chain within each model, including edits. The worker groups material parts by occurrence. It locates planar rims within 2 mm of a seed plane and tests the infill's depth and footprint there. The shared area must cover at least 75% of each footprint. The convex hull of infill points is only a matching heuristic. The patch uses the actual rim and [constrained triangulation](https://shapely.readthedocs.io/en/2.1.2/reference/shapely.constrained_delaunay_triangles.html). For door notches it pairs the missing threshold chords on the two faces. This adapts the selective opening treatment in [van der Vaart et al., §3.1.3, figure 8](https://www.mdpi.com/2220-9964/14/12/465) to already cut host meshes. Unmatched infills stay in the input.

The [geometric repair step](cfd_patches.py) works without classes, identifiers or opening relationships. After merging equal vertex positions it follows simple free-edge loops and caps nearly planar ones within the span limit. A second search finds inner contours on connected flat panels, including panels spanning several elements. This catches through-openings even when there are no free edges. The report counts linked and sealed IFC occurrences separately. `patchedHoles` counts size-based caps, including both sides when applicable.

### Choose the extraction method

The [worker](cfd.py) selects the initial path according to the number of prepared triangles after filtering, IFC repairs and free-edge patches. The report records the stage in `diagnostics.extraction`.

| Stage | Method |
| --- | --- |
| `source-faces` | For up to 25,000 prepared triangles without free edges, [libigl outer_hull](https://github.com/libigl/libigl/blob/main/include/igl/copyleft/cgal/outer_hull.cpp) splits intersections and keeps the faces adjoining unbounded space. This follows the [mesh arrangement approach](https://www.cs.columbia.edu/cg/mesh-arrangements/mesh-arrangements-for-solid-geometry-siggraph-2016-compressed-zhou-et-al.pdf). The worker then searches for inner contours and repeats extraction if it adds caps. |
| `exposed-components` | Above 25,000 prepared triangles or with open boundaries, the worker searches for inner contours first. On smaller intersecting meshes it checks whether free edges persist after splitting T-junctions. It then uses [exterior visibility probes](cfd_exterior.py) to select whole connected components for editing. Traversal crosses edges shared by exactly two faces. |
| `exposed-panels` | On request, the visibility pass restricts traversal to neighbouring faces with nearly parallel normals. One hit retains the whole panel. This removes more hidden geometry while keeping original vertices on retained panels. |
| `split-faces` | When splitting `exposed-panels`, edited `split-faces` or a mesh with open edges, libigl's `remesh_self_intersections(stitch_all=True)` subdivides the contacts. The worker checks that each input face has descendants, then removes duplicate and degenerate triangles. Open facades can remain editable even when they do not bound a solid. |

For `source-faces` with intersections, a temporary 10 µm grid resolves small seams at contacts. After subdivision, a result point within 9 µm of an original vertex takes the nearest original coordinate. New cut points can retain small deviations from the grid rounding. During cleanup, an edited, closed `source-faces` mesh takes this exterior extraction path.

[Gesler et al. (2026)](https://isprs-annals.copernicus.org/articles/XII-4-W1-2026/153/2026/) describe using first-hit rays on IFC meshes to identify visible surfaces for point-cloud comparison. In this worker, `igl.embree` probes every triangle centroid from both sides along the triangle normal. Independent parallel rays from six axial and eight diagonal directions help find surfaces with occluded centroids. Sampling is independent of the viewer camera. The sampling grid contributes no coordinates to the mesh.

Finite sampling can miss a deeply recessed surface. A single visible triangle can retain hidden faces connected to it. An open window can expose internal walls. Compare courtyards, narrow passages, roof edges and the ground interface with **Original**. `visibilityHits` counts distinct hit triangles in the visibility pass and `occludedTriangles` counts triangles removed by visibility filtering. Neither count establishes that the result is closed.

## Validation and export

The editable positions remain in Float64. The worker checks for two oppositely directed faces at each edge, a single link cycle at every vertex, positive signed volume, no degenerate triangles and zero intersecting face pairs. For direct extraction, intersection cutting can leave a triangle that collapses at STL precision. When every welded vertex remains represented, the worker can discard those triangles and retain one original coordinate per welded vertex. It reports the count in `collapsedAtStlPrecision`.

If the working mesh passes and its coordinates change at Float32 precision, the worker validates the rounded, welded STL representation separately. A failure sets `stlPrecisionError` and blocks STL export. An amber **Separate closed surfaces** warning alone permits export. Check whether the disconnected components are separate buildings or parts left behind by a missing facade.

Apply the patch or clear the selected edges before saving. Changes to source geometry, mutation revision, placement or visibility invalidate the preview.

- **Save mesh (OBJ)** saves the indexed working surface, including incomplete or invalid meshes, for further work. A comment records the local origin.
- **Save geometry report** saves JSON with the origin, source selection, method, filter counts, accepted manual edits and validation results. It remains available when STL export is blocked.
- **Export STL** requires a validated surface. Coordinates are local metres with IFC Z up. Add the report's origin to recover the displayed federation coordinates. STL alone has no units or georeferencing.

Review geometric fidelity and flow paths separately, as illustrated by [Pađen et al. on geometry preparation for urban wind simulations](https://doi.org/10.1016/j.buildenv.2024.111978). Prepare the flow domain, volume mesh and solver settings in your CFD tool.

## Transport and limits

The local `/v1/cfd` endpoint accepts up to 512 MiB of binary input. The first eight bytes are `IFCCFD2` and a zero byte, followed by a little-endian uint32 header length at byte 8. JSON begins at byte 16. The array section starts at the next eight-byte boundary with Float64 position values followed by Uint32 indices. Version 1 metadata includes source descriptions, the options and ordered element triangle ranges. `elementId` and `hostElementId` refer to request-local occurrences across the selected models. Multiple material parts of one occurrence share a key.

An initial build omits `operation`. Follow-up requests send the current preview arrays, origin and diagnostics.

| Operation | Input and result |
| --- | --- |
| `propose` | Unordered vertex-index pairs in `edges` and optional `selectedOnly` return the patch kind, new triangle indices and zero-based original triangle ordinals in `removedTriangles`. |
| `repair` | The same selection recomputes the proposal, applies it and returns the updated preview with fresh validation. |
| `clean` | The current extraction stage, triangle count and open edges determine whether to filter panels, split contacts or extract the outer hull. The result records the manual repair count in `cleanedAtRepair`. Running cleanup on `source-faces` or `split-faces` requires a new manual patch since extraction or the last cleanup. |

Manual repair accepts 2–256 selected edges on a preview with at most one million triangles and three million vertices. A rim can contain up to 4,096 vertices. Each walk visits at most 65,536 directed edges. The local checks limit the reveal strip to 32,768 faces and intersection candidates to 100,000 retained faces. The worker checks a 50 million unit work budget and elapsed time at checkpoints. The service interrupts CFD jobs after 360 seconds or on cancellation. Select a smaller area if exact subdivision exceeds the budget.

## Verification

Run the Python tests in the isolated environment. The browser test requires the development viewer on port 5173 and the local analysis service.

```powershell
& .venv-sustainability/Scripts/python.exe -m unittest discover -s tools/sustainability -p 'test_cfd*.py' -v
$env:IFC_LITE_ANALYSIS_E2E = '1'
$env:PLAYWRIGHT_PORT = '5173'
corepack pnpm exec playwright test --project=viewer-appearance-e2e tests/e2e/sustainability-cfd.e2e.spec.ts
```

The [manual tests](test_cfd_manual.py) send binary requests through the worker and compare the proposed and applied triangles. They check repeated repairs, draft sheets, inclined surfaces, preservation of a second unselected opening, blind recesses, branching vertices, crossing faces and double precision away from the patch.

The browser tests measure a rotated wall's lean and thickness in downloaded STL, selective closure of 0.4 m and 1.4 m holes in an inclined panel without any IFC opening data, and the projected area of two 30° roof pitches. Set `IFC_LITE_CFD_FIXTURE` to a local IFC path to exercise the same preview and export checks on another building. For a facade check, cast horizontal rays from outside the original and the STL at the same locations. Compare first-hit depth and its change over height. Exclude window rims when measuring undisturbed walls and check the filled regions separately. Model-specific evidence and private exports stay local.
