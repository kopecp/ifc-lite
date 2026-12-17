/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

test.skip(process.env.IFC_LITE_ANALYSIS_E2E !== '1', 'Start the local analysis service and set IFC_LITE_ANALYSIS_E2E=1.');

// AC20-FZK-Haus #59522 and #59730 give the two roof normals. The 13 × 11 m
// projected roof should still have its 30° slope across both pitches in STL.
function pitchedRoofPlanArea(stl: Buffer) {
  let area = 0;
  for (let face = 84; face + 50 <= stl.length; face += 50) {
    if (Math.abs(stl.readFloatLE(face + 8) - Math.sqrt(3) / 2) > 1e-4) continue;
    const x = stl.readFloatLE(face + 12), y = stl.readFloatLE(face + 16);
    const dx = stl.readFloatLE(face + 24) - x, dy = stl.readFloatLE(face + 28) - y;
    area += Math.abs(dx * (stl.readFloatLE(face + 40) - y) - dy * (stl.readFloatLE(face + 36) - x)) / 2;
  }
  return area;
}

async function openShell(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await page.setViewportSize({ width: 1550, height: 980 });
  await page.goto('/');
  await page.locator('#file-input-open').setInputFiles(file);
  await page.waitForFunction(() => {
    const state = globalThis.__ifc_lite_viewer_store__?.getState();
    return !!state && !state.loading && !state.geometryStreamingActive && state.models.size === 1
      && [...state.models.values()].every(model => model.ifcDataStore && model.loadState === 'complete');
  }, undefined, { timeout: 180000 });
  await page.getByRole('tab', { name: 'CFD', exact: true }).click();
  await page.locator('[data-command-id="cfd:shell"]').first().click();
  const dialog = page.getByRole('region', { name: 'External CFD shell' });
  await expect(dialog.getByRole('spinbutton', { name: 'Maximum hole span (m)' })).toHaveValue('1');
  await expect(dialog.getByRole('checkbox', { name: 'Seal IFC windows and doors' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Use visible elements' })).not.toBeChecked();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return dialog;
}

test('IFC building → validated exterior CFD surface → metric STL', async ({ page }, info) => {
  test.setTimeout(600000);
  const file = process.env.IFC_LITE_CFD_FIXTURE || join(process.cwd(), 'apps/viewer/public/_fixtures/AC20-FZK-Haus.ifc');
  test.skip(!existsSync(file), 'The real IFC fixture is absent. Run pnpm fixtures and stage AC20-FZK-Haus.ifc.');
  const dialog = await openShell(page, file);
  await page.screenshot({ path: info.outputPath('cfd-model.png') });
  await dialog.getByRole('button', { name: 'Generate preview' }).click();
  // Large uploads evict requests from the Chromium inspector cache. Verify
  // the user-visible preview and its saved files, independent of that cache.
  const exporting = dialog.getByRole('button', { name: 'Export STL' });
  await expect(exporting.or(dialog.getByRole('alert')).first()).toBeVisible({ timeout: 370000 });
  if (await dialog.getByRole('alert').isVisible()) throw new Error(await dialog.getByRole('alert').innerText());
  const [report] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save geometry report' }).click()]);
  const metadata = JSON.parse(await readFile(await report.path(), 'utf8'));
  await report.saveAs(info.outputPath('cfd-output.json'));
  await writeFile(info.outputPath('diagnostics.json'), JSON.stringify(metadata.diagnostics, null, 2));
  expect(metadata.diagnostics.algorithm).toBe('exterior-3d');
  expect(metadata.diagnostics.sealOpenings).toBe(true);
  if (!process.env.IFC_LITE_CFD_FIXTURE) expect(metadata.diagnostics.extraction).toBe('source-faces');
  expect(metadata.diagnostics.gapTolerance).toBe(1);
  expect(metadata.diagnostics.sealedOpenings).toBeGreaterThanOrEqual(0);
  expect(metadata.diagnostics.patchedHoles).toBeGreaterThanOrEqual(0);
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  await page.screenshot({ path: info.outputPath('cfd-shell.png') });
  if (metadata.diagnostics.extraction === 'exposed-components') {
    expect(metadata.diagnostics.occludedTriangles).toBeGreaterThan(0);
    await expect(exporting).toBeEnabled({ enabled: metadata.diagnostics.watertight });
    const [work] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save mesh (OBJ)' }).click()]);
    await work.saveAs(info.outputPath('cfd-working.obj'));
    const lines = (await readFile(await work.path(), 'utf8')).split('\n');
    expect(lines.filter(line => line.startsWith('f ')).length).toBe(metadata.diagnostics.outputTriangles);
    expect(lines.filter(line => line.startsWith('v ')).length).toBe(metadata.diagnostics.outputVertices);
    await dialog.getByRole('button', { name: 'Original', exact: true }).click();
    await page.screenshot({ path: info.outputPath('cfd-original.png') });
    await dialog.getByRole('button', { name: 'Shell', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove hidden faces' }).click();
    const undo = dialog.getByRole('button', { name: 'Undo cleanup' });
    await expect(undo).toBeVisible({ timeout: 180000 });
    await page.screenshot({ path: info.outputPath('cfd-panels.png') });
    await dialog.getByRole('button', { name: 'Split intersections' }).click();
    await expect(dialog.getByText('Intersections split on source planes')).toBeVisible({ timeout: 180000 });
    await undo.click();
    await undo.click();
    await expect(dialog.getByRole('button', { name: 'Remove hidden faces' })).toBeVisible();
    if (metadata.diagnostics.boundaryEdges) {
      await dialog.getByRole('button', { name: 'Find open edges' }).click();
      await expect(dialog.getByText(/Open edge group/)).toBeVisible();
      await page.screenshot({ path: info.outputPath('cfd-inspect.png') });
    }
    return;
  }
  await expect(exporting).toBeEnabled();
  const before = await canvas.screenshot();
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('CFD viewport has no dimensions.');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 3, bounds.y + bounds.height / 3, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => before.equals(await canvas.screenshot())).toBe(false);
  await dialog.getByRole('button', { name: 'Reset view' }).click();
  await expect.poll(async () => before.equals(await canvas.screenshot())).toBe(true);
  await dialog.getByRole('button', { name: 'Original', exact: true }).click();
  await expect.poll(async () => before.equals(await canvas.screenshot())).toBe(false);
  await page.screenshot({ path: info.outputPath('cfd-original.png') });
  await dialog.getByRole('button', { name: 'Shell', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Show source edges' }).check();
  await expect.poll(async () => before.equals(await canvas.screenshot())).toBe(false);
  await page.screenshot({ path: info.outputPath('cfd-source-comparison.png') });
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export STL' }).click()]);
  const bytes = await readFile(await download.path());
  await download.saveAs(info.outputPath('cfd-output.stl'));
  if (!process.env.IFC_LITE_CFD_FIXTURE) {
    expect(metadata.diagnostics.sealedOpenings).toBeGreaterThan(0);
    expect(pitchedRoofPlanArea(bytes)).toBeGreaterThan(130);
  }
  expect(metadata.diagnostics.watertight).toBe(true);
  expect(metadata.diagnostics.boundaryEdges).toBe(0);
  expect(metadata.diagnostics.nonManifoldEdges).toBe(0);
  expect(metadata.diagnostics.nonManifoldVertices).toBe(0);
  expect(metadata.diagnostics.degenerateTriangles).toBe(0);
  expect(metadata.diagnostics.orientationErrors).toBe(0);
  expect(metadata.diagnostics.volume).toBeGreaterThan(0);
  expect(metadata.diagnostics.selfIntersections).toBe(0);
  expect(bytes.readUInt32LE(80)).toBe(metadata.diagnostics.outputTriangles);
  expect(bytes.length).toBe(84 + metadata.diagnostics.outputTriangles * 50);
  expect(metadata.origin).toHaveLength(3);
  expect(metadata.sources).toHaveLength(1);
  expect(metadata.diagnostics.units).toBe('m');
  await dialog.getByRole('button', { name: 'Change settings' }).click();
  await expect(dialog.getByRole('button', { name: 'Export STL' })).toHaveCount(0);
});

test('a rotated IfcWall keeps its 2.4 m lean over 3.2 m of height in the exported STL', async ({ page }, info) => {
  // The wall runs along (0.8, 0.6, 0) in plan. Its horizontal 6 × 0.3 m
  // profile travels 4 m along local (0, 0.6, 0.8). Extrusion is oblique.
  const step = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('leaning.ifc','2026-12-17T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#4=IFCUNITASSIGNMENT((#3));
#5=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#2,$);
#6=IFCPROJECT('0000000000000000000006',$,'Test',$,$,$,$,(#5),#4);
#7=IFCLOCALPLACEMENT($,#2);
#8=IFCSITE('0000000000000000000008',$,'Site',$,$,#7,$,$,.ELEMENT.,$,$,$,$,$);
#9=IFCRELAGGREGATES('0000000000000000000009',$,$,$,#6,(#8));
#10=IFCDIRECTION((0.,0.,1.));
#11=IFCDIRECTION((0.8,0.6,0.));
#12=IFCAXIS2PLACEMENT3D(#1,#10,#11);
#13=IFCLOCALPLACEMENT(#7,#12);
#14=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,6.,0.3);
#15=IFCDIRECTION((0.,0.6,0.8));
#16=IFCEXTRUDEDAREASOLID(#14,#2,#15,4.);
#17=IFCSHAPEREPRESENTATION(#5,'Body','SweptSolid',(#16));
#18=IFCPRODUCTDEFINITIONSHAPE($,$,(#17));
#19=IFCWALL('0000000000000000000019',$,'Inclined wall',$,$,#13,#18,$,.NOTDEFINED.);
#20=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000020',$,$,$,(#19),#8);
ENDSEC;
END-ISO-10303-21;`;
  const dialog = await openShell(page, { name: 'leaning.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(step) });
  await dialog.getByRole('spinbutton', { name: 'Maximum hole span (m)' }).fill('0');
  await dialog.getByRole('checkbox', { name: 'Seal IFC windows and doors' }).uncheck();
  await dialog.getByRole('button', { name: 'Generate preview' }).click();
  const exporting = dialog.getByRole('button', { name: 'Export STL' });
  await expect(exporting).toBeEnabled({ timeout: 60000 });
  await page.screenshot({ path: info.outputPath('leaning-wall.png') });
  const [download] = await Promise.all([page.waitForEvent('download'), exporting.click()]);
  const bytes = await readFile(await download.path());
  await download.saveAs(info.outputPath('leaning-wall.stl'));
  const along: number[] = [], across: number[] = [], heights: number[] = [];
  for (let face = 84; face + 50 <= bytes.length; face += 50) {
    for (const offset of [face + 12, face + 24, face + 36]) {
      const x = bytes.readFloatLE(offset), y = bytes.readFloatLE(offset + 4), z = bytes.readFloatLE(offset + 8);
      along.push(.8 * x + .6 * y);
      across.push(-.6 * x + .8 * y - .75 * z); // Undo only the designed 2.4 / 3.2 shear.
      heights.push(z);
    }
  }
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  expect(span(along)).toBeCloseTo(6, 4);
  expect(span(across)).toBeCloseTo(.3, 4);
  expect(span(heights)).toBeCloseTo(3.2, 4);
});

test('geometry alone seals the 0.4 m hole and keeps the 1.4 m passage in an inclined proxy', async ({ page }, info) => {
  // No opening entities, fillings or hosted relationships. The two holes
  // belong to the swept profile of a single 6 × 3 m panel, 0.3 m thick.
  const step = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('panel.ifc','2026-12-17T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#4=IFCUNITASSIGNMENT((#3));
#5=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#2,$);
#6=IFCPROJECT('0000000000000000000006',$,'Test',$,$,$,$,(#5),#4);
#7=IFCLOCALPLACEMENT($,#2);
#8=IFCSITE('0000000000000000000008',$,'Site',$,$,#7,$,$,.ELEMENT.,$,$,$,$,$);
#9=IFCRELAGGREGATES('0000000000000000000009',$,$,$,#6,(#8));
#10=IFCDIRECTION((0.48,-0.64,0.6));
#11=IFCDIRECTION((0.8,0.6,0.));
#12=IFCAXIS2PLACEMENT3D(#1,#10,#11);
#13=IFCLOCALPLACEMENT(#7,#12);
#20=IFCCARTESIANPOINT((0.,0.));
#21=IFCCARTESIANPOINT((6.,0.));
#22=IFCCARTESIANPOINT((6.,3.));
#23=IFCCARTESIANPOINT((0.,3.));
#24=IFCPOLYLINE((#20,#21,#22,#23,#20));
#30=IFCCARTESIANPOINT((1.3,1.3));
#31=IFCCARTESIANPOINT((1.3,1.7));
#32=IFCCARTESIANPOINT((1.7,1.7));
#33=IFCCARTESIANPOINT((1.7,1.3));
#34=IFCPOLYLINE((#30,#31,#32,#33,#30));
#40=IFCCARTESIANPOINT((3.8,0.8));
#41=IFCCARTESIANPOINT((3.8,2.2));
#42=IFCCARTESIANPOINT((5.2,2.2));
#43=IFCCARTESIANPOINT((5.2,0.8));
#44=IFCPOLYLINE((#40,#41,#42,#43,#40));
#50=IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,#24,(#34,#44));
#51=IFCDIRECTION((0.,0.,1.));
#52=IFCEXTRUDEDAREASOLID(#50,#2,#51,0.3);
#53=IFCSHAPEREPRESENTATION(#5,'Body','SweptSolid',(#52));
#54=IFCPRODUCTDEFINITIONSHAPE($,$,(#53));
#55=IFCBUILDINGELEMENTPROXY('0000000000000000000055',$,'Panel',$,$,#13,#54,$,.NOTDEFINED.);
#56=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000056',$,$,$,(#55),#8);
ENDSEC;
END-ISO-10303-21;`;
  const dialog = await openShell(page, { name: 'panel.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(step) });
  await dialog.getByRole('checkbox', { name: 'Seal IFC windows and doors' }).uncheck();
  for (const span of [0, .5]) {
    await dialog.getByRole('spinbutton', { name: 'Maximum hole span (m)' }).fill(String(span));
    await dialog.getByRole('button', { name: 'Generate preview' }).click();
    const exporting = dialog.getByRole('button', { name: 'Export STL' });
    await expect(exporting.or(dialog.getByRole('alert')).first()).toBeVisible({ timeout: 60000 });
    if (await dialog.getByRole('alert').isVisible()) throw new Error(await dialog.getByRole('alert').innerText());
    await page.screenshot({ path: info.outputPath(`panel-${span}.png`) });
    await expect(exporting).toBeEnabled();
    const [download] = await Promise.all([page.waitForEvent('download'), exporting.click()]);
    await download.saveAs(info.outputPath(`panel-${span}.stl`));
    const stl = await readFile(await download.path());
    // Measure both sides in the original profile plane. The reveal faces
    // project to lines. Closing only the small hole adds 0.16 m² per side.
    let minDepth = Infinity, maxDepth = -Infinity;
    const project = (offset: number) => {
      const x = stl.readFloatLE(offset), y = stl.readFloatLE(offset + 4), z = stl.readFloatLE(offset + 8);
      const depth = .48 * x - .64 * y + .6 * z;
      minDepth = Math.min(minDepth, depth);
      maxDepth = Math.max(maxDepth, depth);
      return { u: .8 * x + .6 * y, v: -.36 * x + .48 * y + .8 * z };
    };
    let front = 0, back = 0;
    for (let face = 84; face + 50 <= stl.length; face += 50) {
      const [a, b, c] = [face + 12, face + 24, face + 36].map(project);
      const area = ((b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u)) / 2;
      if (area > 0) front += area;
      else back -= area;
    }
    const expected = 6 * 3 - 1.4 ** 2 - (span === 0 ? .4 ** 2 : 0);
    expect(maxDepth - minDepth).toBeCloseTo(.3, 4);
    expect(front).toBeCloseTo(expected, 3);
    expect(back).toBeCloseTo(expected, 3);
    if (span === .5) {
      // The larger passage is a tunnel in a closed solid. Both caps and
      // removal of all reveal faces are needed to obtain a valid solid.
      const canvas = dialog.locator('canvas');
      const bounds = await canvas.boundingBox();
      if (!bounds) throw new Error('CFD viewport has no dimensions.');
      const pick = (x: number, y: number) => page.mouse.click(bounds.x + bounds.width * x, bounds.y + bounds.height * y);
      await dialog.getByRole('button', { name: 'Repair holes' }).click();
      await pick(.65, .413);
      await expect(dialog.getByText('Selected edges · 1')).toBeVisible();
      await expect(exporting).toBeDisabled();
      await pick(.731, .5);
      const apply = dialog.getByRole('button', { name: 'Apply patch' });
      await expect(apply).toBeEnabled({ timeout: 30000 });
      await pick(.584, .5);
      await expect(dialog.getByText('Selected edges · 3')).toBeVisible();
      await expect(apply).toBeEnabled({ timeout: 30000 });
      await page.screenshot({ path: info.outputPath('proposed-patch.png') });
      await apply.click();
      await expect(dialog.getByText('Manual repairs')).toBeVisible({ timeout: 30000 });
      await expect(exporting).toBeEnabled();
      await page.screenshot({ path: info.outputPath('applied-patch.png') });
      const [edited] = await Promise.all([page.waitForEvent('download'), exporting.click()]);
      await edited.saveAs(info.outputPath('applied-patch.stl'));
      const solid = await readFile(await edited.path());
      let volume = 0;
      for (let face = 84; face + 50 <= solid.length; face += 50) {
        const [a, b, c] = [12, 24, 36].map(offset => [0, 4, 8].map(axis => solid.readFloatLE(face + offset + axis)));
        volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2])
          + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      }
      expect(volume).toBeCloseTo(6 * 3 * .3, 4);
      await dialog.getByRole('button', { name: 'Undo patch' }).click();
      const [undone] = await Promise.all([page.waitForEvent('download'), exporting.click()]);
      expect((await readFile(await undone.path())).equals(stl)).toBe(true);
    }
    await dialog.getByRole('button', { name: 'Change settings' }).click();
  }
});

test('an open mesh can be closed one triangle at a time without enabling STL too early', async ({ page }, info) => {
  test.setTimeout(90000);
  const step = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('open.ifc','2026-12-17T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#4=IFCUNITASSIGNMENT((#3));
#5=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#2,$);
#6=IFCPROJECT('0000000000000000000006',$,'Test',$,$,$,$,(#5),#4);
#7=IFCLOCALPLACEMENT($,#2);
#8=IFCSITE('0000000000000000000008',$,'Site',$,$,#7,$,$,.ELEMENT.,$,$,$,$,$);
#9=IFCRELAGGREGATES('0000000000000000000009',$,$,$,#6,(#8));
#10=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(2.,0.,0.),(2.,2.,0.),(0.,2.,0.),(0.,0.,2.),(2.,0.,2.),(2.,2.,2.),(0.,2.,2.)));
#11=IFCTRIANGULATEDFACESET(#10,$,.F.,((1,3,2),(1,4,3),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,4,8),(3,8,7),(4,1,5),(4,5,8)),$);
#12=IFCSHAPEREPRESENTATION(#5,'Body','Tessellation',(#11));
#13=IFCPRODUCTDEFINITIONSHAPE($,$,(#12));
#14=IFCBUILDINGELEMENTPROXY('0000000000000000000014',$,'Open cube',$,$,#7,#13,$,.NOTDEFINED.);
#15=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000015',$,$,$,(#14),#8);
ENDSEC;
END-ISO-10303-21;`;
  const dialog = await openShell(page, { name: 'open.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(step) });
  await dialog.getByRole('spinbutton', { name: 'Maximum hole span (m)' }).fill('0');
  await dialog.getByRole('button', { name: 'Generate preview' }).click();
  await dialog.getByRole('button', { name: 'Find open edges' }).click();
  await expect(dialog.getByText('Open edge group · 1 / 1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Select rim' }).click();
  await expect(dialog.getByText('Selected edges · 4')).toBeVisible();
  await expect(dialog.getByText('Triangles to add · 2')).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: info.outputPath('rim-proposal.png') });
  await dialog.getByRole('button', { name: 'Clear selection' }).click();
  await dialog.getByRole('button', { name: 'Reset view' }).click();
  await dialog.getByRole('checkbox', { name: 'Connect only selected edges' }).check();
  const exporting = dialog.getByRole('button', { name: 'Export STL' });
  const apply = dialog.getByRole('button', { name: 'Apply patch' });
  const canvas = dialog.locator('canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('CFD viewport has no dimensions.');
  const pick = (x: number, y: number) => page.mouse.click(bounds.x + bounds.width * x, bounds.y + bounds.height * y);
  const aspect = bounds.width / bounds.height;
  await pick(.5 - .168249 / aspect, .347);
  await pick(.5 + .224194 / aspect, .331);
  await expect(dialog.getByText('Triangles to add · 1')).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: info.outputPath('triangle-proposal.png') });
  await apply.click();
  await expect(dialog.getByText('Manual repairs')).toBeVisible({ timeout: 20000 });
  await expect(exporting).toBeDisabled();
  await pick(.5 + .169242 / aspect, .198);
  await pick(.5 - .223201 / aspect, .214);
  await expect(apply).toBeEnabled({ timeout: 20000 });
  await apply.click();
  await expect(exporting).toBeEnabled({ timeout: 20000 });
  const [report] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save geometry report' }).click()]);
  const { diagnostics } = JSON.parse(await readFile(await report.path(), 'utf8'));
  expect(diagnostics).toMatchObject({ manualRepairs: 2, boundaryEdges: 0, watertight: true, volume: 8, outputTriangles: 12 });
});
