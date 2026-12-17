/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
export const engineeringWorkspacesEn = {
  'ribbon.tab.sustainability': 'Sustainability',
  'ribbon.tab.cfd': 'CFD',
  'engineering.project': 'Project and references',
  'engineering.model': 'Build the model',
  'engineering.energy': 'Energy model',
  'engineering.levels': 'Levels',
  'engineering.pdf': 'PDF on level',
  'engineering.workflow': 'Workflow',
  'engineering.sustainability.title': 'From plans to an energy model',
  'engineering.sustainability.description': 'Manual modeling with the existing IFC tools. Changes use the same model, history and editing permissions.',
  'engineering.sustainability.project': 'Start a blank model, or open an IFC. Choose the active model and storey in Model mode. Levels opens the existing manager for names, elevations and floor-to-floor heights.',
  'engineering.sustainability.pdf': 'Place grids, then use PDF on level. Choose a PDF and page. Mark two points and enter their distance in metres. Point A starts at the active floor origin, with A to B along the local X axis. Adjust position and rotation in 3D. Choose Place reference to trace over it in Plan or Split. The sheet stays at its original elevation if the level moves.',
  'engineering.sustainability.model': 'Trace walls, slabs, roofs and openings using the existing plan and 3D tools. Make rooms supports drawn outlines, picking enclosed wall regions and Auto. Review the room heights and envelopes.',
  'engineering.sustainability.saveReference': 'To retain a placed PDF with the model, use Save into model in the reference library. Choose Image for a raster annotation and export IFCZIP with its texture, or PDF vectors for supported drawing geometry. Keep the original PDF separately; placing a workspace reference alone does not embed it in an IFC.',
  'engineering.sustainability.export': 'Save the IFC model. Energy export uses IfcSpace rooms and offers Honeybee HBJSON and Dragonfly DFJSON. Review the geometry and thermal assumptions in the receiving tool; direct DesignBuilder/gbXML export is not implemented.',
  'engineering.sustainability.recognition': 'Automatic wall recognition and OCR are not implemented. Existing PDF vectors create drawing annotations, not walls.',
  'engineering.sustainability.collaboration': 'Model editing follows the collaboration role. The existing PDF reference tool is currently unavailable inside a shared room.',
  'engineering.cfd.models': 'Source models',
  'engineering.cfd.export': 'Source export',
  'engineering.cfd.title': 'CFD preparation',
  'engineering.cfd.description': 'Load and position source models for an external building envelope.',
  'engineering.cfd.status': 'External envelope generation is not implemented yet.',
  'engineering.cfd.guidance': 'Use the hierarchy to inspect architecture, structure, facade and surroundings. Reposition models to check alignment. IFC and GLB export preserve source geometry; they do not produce a sealed CFD envelope.',
  'engineering.cfd.next': 'The next stage needs explicit source-model selection, a simplification preview and checks for gaps, intersecting faces and closed volumes before shell export. Meshing and flow simulation remain outside this viewer.',
} as const;
