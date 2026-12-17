# External CFD obstacle shell

The CFD tab builds a read-only preview from selected loaded models. It includes the existing mesh exporter’s GPU instances and CPU readback. The visible-only option uses the shared export visibility resolver for model visibility, hidden elements, isolation and class filters. Geometry follows the displayed federation placement exactly once. Any change to its source, placement or visibility invalidates the preview.

Generation runs in the local analysis worker through `/v1/cfd`. It needs the dependencies in `requirements.txt`. Start the existing local analysis service with `scripts/local-viewer.ps1 -Mode analysis`. No mesh is sent to an external service. The worker process provides timeout and cancellation.

The version 1 input contains triangle `positions`, `indices`, `origin`, `cellSize`, `closingRadius` and source descriptions. Coordinates are rebased metres with IFC Z-up axes. The implementation rasterizes triangle/cube intersections conservatively, optionally closes gaps with a spherical neighbourhood, and fills cavities disconnected from the exterior. Open courtyards and passages remain connected to exterior air unless the chosen closing radius seals them.

An open architectural facade can therefore leave interior walls in the obstacle surface. The user must inspect and choose the closing scale or adjust the source models. A closed surface alone does not establish that the obstacle represents the intended building envelope.

The surface comes from [scikit-image’s Lewiner marching cubes](https://scikit-image.org/docs/stable/api/skimage.measure.html#skimage.measure.marching_cubes). It checks edge incidence, orientation, connected surface components and signed volume. The result reports the measured values and explicitly marks self-intersection validation as unperformed. Downstream meshing tools must validate this condition. Meshing a flow domain and running a solver remain external tasks.

Detail size is expressed in metres. Conservative rasterization can expand a surface by one cell along each coordinate axis. Closing radius is rounded upward to whole cells, and the actual value appears in the report. Narrow passages, openings and details near these scales can disappear. The preview can overlay the original source edges.

Work is bounded by 250,000 source triangles, four million voxels, 40 million triangle/cell candidates, 250 million closing-neighbour operations and 400,000 output triangles. A conservative surface-detail bound is checked before marching cubes. Exceeding a budget rejects the job with guidance to increase detail size or narrow the selection. It never exports a partial result as a complete shell.

Binary STL stores local metre coordinates and Z-up axes. STL itself has no units or georeferencing, so the separate JSON geometry report records the local origin, source model descriptions, simplification parameters and diagnostics. Adding the report’s origin to an STL vertex restores the displayed federation coordinate. The report does not claim to reconstruct an external map CRS. Export remains disabled after failed edge checks or a stale source.

The implementation is an optional surface preparation adapter. IFC decoding and source tessellation remain owned by the canonical IFC Lite geometry pipeline. No original model or collaborative document is mutated.

Run the backend invariant tests with the isolated interpreter.

```powershell
& .venv-sustainability/Scripts/python.exe -m unittest discover -s tools/sustainability -p test_cfd.py -v
```

The fixtures check a cube, overlapping and separated buildings, a courtyard, a narrow gap with and without closing, an open input surface, resolution changes, rebasing and invalid inputs. Viewer tests additionally check federation selection, visibility, placement applied once, staleness and the binary STL contract. The opt-in `sustainability-cfd.e2e.spec.ts` uses the real Archicad FZK house, the local backend, the preview and both downloadable artifacts.
