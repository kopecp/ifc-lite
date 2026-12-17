/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

test.skip(process.env.IFC_LITE_ANALYSIS_E2E !== '1', 'Start the local analysis service and set IFC_LITE_ANALYSIS_E2E=1.');

test('IFC building → validated exterior CFD surface → metric STL', async ({ page }, info) => {
  test.setTimeout(420000);
  const file = process.env.IFC_LITE_CFD_FIXTURE || join(process.cwd(), 'apps/viewer/public/_fixtures/AC20-FZK-Haus.ifc');
  test.skip(!existsSync(file), 'The real IFC fixture is absent. Run pnpm fixtures and stage AC20-FZK-Haus.ifc.');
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
  await dialog.getByRole('spinbutton', { name: 'Simplification tolerance (m)' }).fill('0.05');
  await dialog.getByRole('spinbutton', { name: 'Gap tolerance (m)' }).fill('0.1');
  const automatic = dialog.getByRole('checkbox', { name: 'Automatic area filter' });
  await expect(automatic).toBeChecked();
  if (!process.env.IFC_LITE_CFD_FIXTURE) {
    await automatic.uncheck();
    await dialog.getByRole('spinbutton', { name: 'Minimum projected area' }).fill('0.01');
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('cfd-model.png') });
  await dialog.getByRole('button', { name: 'Generate preview' }).click();
  // Large uploads evict requests from the Chromium inspector cache. Verify
  // the user-visible preview and its saved files, independent of that cache.
  const exporting = dialog.getByRole('button', { name: 'Export STL' });
  await expect(exporting.or(dialog.getByRole('alert')).first()).toBeVisible({ timeout: 225000 });
  await expect(exporting).toBeEnabled();
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  await page.screenshot({ path: info.outputPath('cfd-shell.png') });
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
  const [report] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save geometry report' }).click()]);
  const metadata = JSON.parse(await readFile(await report.path(), 'utf8'));
  await report.saveAs(info.outputPath('cfd-output.json'));
  await writeFile(info.outputPath('diagnostics.json'), JSON.stringify(metadata.diagnostics, null, 2));
  expect(metadata.diagnostics.algorithm).toBe('planar-envelope');
  expect(metadata.diagnostics.automaticPlaneArea).toBe(Boolean(process.env.IFC_LITE_CFD_FIXTURE));
  if (!process.env.IFC_LITE_CFD_FIXTURE) expect(metadata.diagnostics.minimumPlaneArea).toBe(0.01);
  expect(metadata.diagnostics.sourcePlanes).toBeGreaterThan(0);
  expect(metadata.diagnostics.watertight).toBe(true);
  expect(metadata.diagnostics.boundaryEdges).toBe(0);
  expect(metadata.diagnostics.nonManifoldEdges).toBe(0);
  expect(metadata.diagnostics.nonManifoldVertices).toBe(0);
  expect(metadata.diagnostics.degenerateTriangles).toBe(0);
  expect(metadata.diagnostics.orientationErrors).toBe(0);
  expect(metadata.diagnostics.volume).toBeGreaterThan(0);
  expect(metadata.diagnostics.selfIntersections).toBe('not_checked');
  expect(bytes.readUInt32LE(80)).toBe(metadata.diagnostics.outputTriangles);
  expect(bytes.length).toBe(84 + metadata.diagnostics.outputTriangles * 50);
  expect(metadata.origin).toHaveLength(3);
  expect(metadata.sources).toHaveLength(1);
  expect(metadata.diagnostics.units).toBe('m');
  await dialog.getByRole('button', { name: 'Change settings' }).click();
  await expect(dialog.getByRole('button', { name: 'Export STL' })).toHaveCount(0);
});
