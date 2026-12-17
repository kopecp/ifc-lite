/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reviewPlan } from './sustainability-plan';

// Explicit opt-in. The browser asks the real loopback service to compute
// topology and both export files from an in-memory PDF and IFC model.
test.skip(process.env.IFC_LITE_ANALYSIS_E2E !== '1', 'Start the local analysis service and set IFC_LITE_ANALYSIS_E2E=1.');

async function previewSpaces(page: Page, file: string) {
  await page.setViewportSize({ width: 1550, height: 980 });
  await page.goto('/');
  const source = join(process.cwd(), 'apps/viewer/public', file);
  test.skip(!existsSync(source), 'Missing IFC fixture. Run pnpm fixtures and restore the viewer sample.');
  await page.locator('#file-input-open').setInputFiles(source);
  await page.waitForFunction(() => {
    const state = globalThis.__ifc_lite_viewer_store__?.getState();
    return !!state && !state.loading && !state.geometryStreamingActive && state.models.size === 1
      && [...state.models.values()].every(model => model.ifcDataStore && model.loadState === 'complete');
  }, undefined, { timeout: 30000 });
  await page.getByRole('tab', { name: 'Sustainability', exact: true }).click();
  await page.locator('[data-command-id="sustainability:analytical"]').first().click();
  const dialog = page.getByRole('dialog', { name: 'Analytical model' });
  await expect(dialog.getByRole('radio', { name: 'IfcSpace' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Build preview' }).click();
  await expect(dialog.locator('canvas').or(dialog.getByRole('alert')).first()).toBeVisible({ timeout: 50000 });
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('group', { name: 'IFC context' }).getByRole('checkbox').first().check();
  await dialog.getByRole('button', { name: 'Fit', exact: true }).click();
  return dialog;
}

test('Archicad FZK house → rooms and glazing in context', async ({ page }, info) => {
  const dialog = await previewSpaces(page, '_fixtures/AC20-FZK-Haus.ifc');
  await expect(dialog.getByText('7 zones · 49 surfaces · 13 openings')).toBeVisible();
  await expect(dialog.getByText(/Reconstructed 7 closed IfcSpace meshes/)).toBeVisible();
  await dialog.screenshot({ path: info.outputPath('energy-fzk.png') });
  await dialog.getByRole('button', { name: 'Energy model only' }).click();
  await dialog.getByRole('button', { name: 'Fit', exact: true }).click();
  await dialog.screenshot({ path: info.outputPath('energy-fzk-solo.png') });
  const [download] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export gbXML' }).click(),
  ]);
  const xml = await readFile(await download.path(), 'utf8');
  await download.saveAs(info.outputPath('energy-fzk.xml'));
  expect(xml.match(/<Space /g)).toHaveLength(7);
  expect(xml.match(/openingType="FixedWindow"/g)).toHaveLength(11);
  expect(xml.match(/openingType="NonSlidingDoor"/g)).toHaveLength(2);
  const [hb] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export HBJSON' }).click(),
  ]);
  expect(JSON.parse(await readFile(await hb.path(), 'utf8')).rooms).toHaveLength(7);
  await hb.saveAs(info.outputPath('energy-fzk.hbjson'));
});

test('imported architectural sample → native IfcSpace preview and IFC overlay', async ({ page }, info) => {
  const dialog = await previewSpaces(page, 'samples/building-architecture.ifc');
  await expect(dialog.getByText(/2 zones ·/)).toBeVisible();
  await dialog.screenshot({ path: info.outputPath('energy-spaces.png') });
});

test('placed PDF and IFC walls → inspect energy surfaces in context → export gbXML and HBJSON', async ({ page }, info) => {
  const review = await reviewPlan(page, false);
  await review.getByRole('button', { name: 'Create included (4)' }).click();
  await expect(page.getByText(/IFC walls created · 4/).first()).toBeVisible();
  await page.locator('[data-command-id="sustainability:analytical"]').first().click();
  const dialog = page.getByRole('dialog', { name: 'Analytical model' });
  await expect(dialog.getByRole('radio', { name: 'Wall axes' })).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Export gbXML' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Build preview' }).click();
  const canvas = dialog.locator('canvas');
  await expect(canvas.or(dialog.getByRole('alert')).first()).toBeVisible({ timeout: 50000 });
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByText('1 zone · 6 surfaces · 0 openings')).toBeVisible();
  await expect(dialog.getByText(/TopologicPy verified/)).toBeVisible();
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Missing 3D scene');
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.click(x, y);
  await expect(dialog.getByText('Gross area')).toBeVisible();
  await dialog.screenshot({ path: info.outputPath('energy-preview.png') });
  const before = await canvas.screenshot();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 170, y - 100, { steps: 10 });
  await page.mouse.up();
  expect(before.equals(await canvas.screenshot())).toBe(false);
  await dialog.getByRole('button', { name: 'Top', exact: true }).click();
  await dialog.getByLabel('Roofs', { exact: true }).uncheck();
  await dialog.getByRole('slider').fill('32');
  const solo = await canvas.screenshot();
  await dialog.getByRole('group', { name: 'Drawing references' }).getByRole('checkbox').first().check();
  await expect.poll(async () => solo.equals(await canvas.screenshot())).toBe(false);
  const drawing = await canvas.screenshot();
  await dialog.getByRole('group', { name: 'IFC context' }).getByRole('checkbox').first().check();
  await expect.poll(async () => drawing.equals(await canvas.screenshot())).toBe(false);
  await dialog.screenshot({ path: info.outputPath('energy-context.png') });
  for (const button of ['Export gbXML', 'Export HBJSON']) {
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: button }).click()]);
    const contents = await readFile(await download.path(), 'utf8');
    await download.saveAs(info.outputPath(button === 'Export gbXML' ? 'drawing.xml' : 'drawing.hbjson'));
    if (button === 'Export gbXML') {
      expect(contents.match(/<Surface /g)).toHaveLength(6);
      expect(contents.match(/<AdjacentSpaceId /g)).toHaveLength(6);
      expect(contents).toContain('<ClosedShell>');
    } else {
      const { rooms } = JSON.parse(contents);
      expect(rooms).toHaveLength(1);
      expect(rooms[0].faces).toHaveLength(6);
    }
  }
  const inspector = dialog.getByRole('combobox', { name: 'Surface', exact: true });
  const firstWall = await inspector.locator('option').filter({ hasText: 'ExteriorWall' }).first().getAttribute('value');
  if (!firstWall) throw new Error('Missing exterior wall');
  await inspector.selectOption(firstWall);
  const wall = await dialog.getByText(/^#\d+$/).textContent();
  await dialog.getByRole('button', { name: 'Select wall in viewer' }).click();
  await expect(dialog).toHaveCount(0);
  const selected = await page.evaluate(() => globalThis.__ifc_lite_viewer_store__?.getState().selectedEntity);
  expect('#' + selected?.expressId).toBe(wall);
});
