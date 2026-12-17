/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ViewerState } from '../../apps/viewer/src/store';
import { reviewPlan } from './sustainability-plan';

declare global { var __ifc_lite_viewer_store__: { getState(): ViewerState }; }
test.beforeEach(async ({ request }) => {
  const probe = await request.get('/@vite/client');
  test.skip(!probe.ok() || !/javascript|ecmascript/i.test(probe.headers()['content-type'] ?? ''),
    'Working-project diagnostics import viewer source modules; run against Vite dev (PLAYWRIGHT_PORT=5173).');
});
async function openProjectDialog(page: Page) {
  await page.getByRole('tab', { name: 'File', exact: true }).click();
  await page.locator('[data-command-id="file:working-project"]').first().click();
  return page.getByRole('dialog', { name: 'Working project', exact: true });
}
/** Read the real IFC overlay, not editor proposals. These diagnostics are also
 * used by the viewer's semantic snap tool and include authored wall geometry. */
async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const state = globalThis.__ifc_lite_viewer_store__.getState(), session = state.session;
    if (!session || session.storeyId === null) throw new Error('No active IFC floor');
    const store = state.models.get(session.modelId)?.ifcDataStore, view = state.mutationViews.get(session.modelId);
    if (!store || !view) throw new Error('No editable IFC target');
    const modulePath = '/src/lib/snap/sources/semantic-walls.ts';
    const { storeyWallAxes } = await import(modulePath);
    const rows = view.getNewEntities();
    return {
      axes: storeyWallAxes(store, view, session.storeyId),
      walls: rows.filter(row => row.type.toUpperCase() === 'IFCWALL').map(row => row.expressId),
      materials: rows.filter(row => row.type.toUpperCase() === 'IFCMATERIAL').map(row => row.attributes[0]),
      layers: rows.filter(row => row.type.toUpperCase() === 'IFCMATERIALLAYER').map(row => {
        const thickness = row.attributes[1];
        return thickness && typeof thickness === 'object' && 'real' in thickness ? thickness.real : thickness;
      }),
      references: state.appearanceReferences.size,
    };
  });
}

test('working project ZIP restores IFC materials, calibrated scan and a partially accepted wall review in a clean browser', async ({ page, browser }, info) => {
  const review = await reviewPlan(page, true);
  await expect(review.getByText('0 of 2 selected')).toBeVisible({ timeout: 20000 });
  await review.getByRole('button', { name: 'Select all', exact: true }).click();
  await review.getByText('Material layers', { exact: true }).click();
  await review.getByLabel('Layer 1 name', { exact: true }).fill('Brick');
  await review.getByLabel('Layer 1 thickness (cm)', { exact: true }).fill('20');
  await review.getByLabel('Layer 1 conductivity', { exact: true }).fill('0.72');
  await review.getByRole('button', { name: 'Add layer', exact: true }).click();
  await review.getByLabel('Layer 2 name', { exact: true }).fill('Insulation');
  await review.getByLabel('Layer 2 thickness (cm)', { exact: true }).fill('10');
  await review.getByLabel('Layer 2 conductivity', { exact: true }).fill('0.036');
  await review.getByRole('button', { name: 'Apply layers to selected', exact: true }).click();
  await expect(review.getByText(/× 30 cm/)).toHaveCount(2);
  await review.getByLabel('Include wall 1').uncheck();
  await review.getByRole('button', { name: 'Create included (1)', exact: true }).click();
  await expect(page.getByText(/IFC walls created · 1/).first()).toBeVisible();
  const before = await snapshot(page);
  expect(before.axes).toHaveLength(1); expect(before.materials).toEqual(['Brick', 'Insulation']); expect(before.layers).toEqual([0.2, 0.1]);
  const project = await openProjectDialog(page);
  const [download] = await Promise.all([page.waitForEvent('download'), project.getByRole('button', { name: 'Download project ZIP', exact: true }).click()]);
  const archive = info.outputPath('partial-wall-review.ifclite.zip'); await download.saveAs(archive);
  await expect(project.getByRole('alert')).toHaveCount(0);

  const clean = await browser.newContext({ viewport: { width: 1550, height: 980 } });
  try {
    const reopened = await clean.newPage(), errors: string[] = [];
    reopened.on('console', event => { if (event.text().includes('[Working project]')) errors.push(event.text()); });
    reopened.on('pageerror', e => { errors.push(e.message); });
    await reopened.goto(new URL('/', page.url()).href);
    const opener = await openProjectDialog(reopened);
    await opener.getByLabel('Open project ZIP', { exact: true }).setInputFiles(archive);
    await expect(opener).toHaveCount(0, { timeout: 30000 });
    await expect.poll(async () => errors.length ? errors : reopened.evaluate(() => {
      const state = globalThis.__ifc_lite_viewer_store__?.getState();
      return { storey: state?.session?.storeyId, loading: state?.loading, references: state?.appearanceReferences.size };
    }), { timeout: 30000 }).toEqual({ storey: expect.any(Number), loading: false, references: 1 });
    await expect.poll(async () => (await snapshot(reopened)).axes.length).toBe(1);
    const restored = await snapshot(reopened);
    expect(restored).toEqual(before);
    await reopened.getByRole('tab', { name: 'Sustainability', exact: true }).click();
    await reopened.locator('[data-command-id="model:detect-walls"]').first().click();
    const draft = reopened.getByRole('dialog', { name: 'Review wall proposals', exact: true });
    await expect(draft.getByText('Resumed saved review', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(draft.getByText('0 of 1 selected', { exact: true })).toBeVisible();
    await expect(draft.getByText(/× 30 cm/)).toHaveCount(1);
    await expect(draft.getByLabel('Include wall 1')).not.toBeChecked();
    // Explicit service failure must not discard a previously saved review.
    await reopened.route('http://127.0.0.1:8766/v1/ai?**', route => route.abort('failed'));
    await draft.getByText('Detection settings', { exact: true }).click();
    await draft.getByLabel(/Enhance with local AI/).check();
    await draft.getByRole('button', { name: 'Run again', exact: true }).click();
    await expect(draft.getByRole('alert')).toContainText('Local analysis unavailable');
    await draft.getByRole('button', { name: 'Resume saved review', exact: true }).click();
    await expect(draft.getByText('0 of 1 selected', { exact: true })).toBeVisible();
    await draft.getByRole('button', { name: 'Select all', exact: true }).click();
    await expect(draft.getByLabel('Layer 1 name', { exact: true })).toHaveValue('Brick');
    await expect(draft.getByLabel('Layer 2 conductivity', { exact: true })).toHaveValue('0.036');
    await draft.screenshot({ path: info.outputPath('resumed-review.png') });
    await draft.getByRole('button', { name: 'Create selected (1)', exact: true }).click();
    await expect(draft).toHaveCount(0);
    await expect.poll(async () => (await snapshot(reopened)).axes.length).toBe(2);
    const after = await snapshot(reopened);
    expect(new Set(after.walls).size).toBe(2); expect(after.materials).toEqual(['Brick', 'Insulation', 'Brick', 'Insulation']);
    expect(after.axes).toEqual(expect.arrayContaining(before.axes));
    await reopened.screenshot({ path: info.outputPath('project-two-walls.png') });
  } finally { await clean.close(); }
});

test('working project folder preserves an external IFC link and refuses a different source before reconnecting it read-only', async ({ page, context }, info) => {
  // OPFS is a real browser directory. Replacing only the picker avoids native
  // chooser automation while exercising the production Folder implementation.
  await context.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', {
    configurable: true, value: () => navigator.storage.getDirectory(),
  }));
  await page.setViewportSize({ width: 1550, height: 980 }); await page.goto('/');
  await page.getByRole('tab', { name: 'Sustainability', exact: true }).click();
  await page.locator('[data-command-id="file:new-blank"]').first().click();
  await expect(page.getByRole('button', { name: 'PDF on level', exact: true })).toBeEnabled({ timeout: 30000 });
  const buffer = await readFile(join(process.cwd(), 'apps/viewer/public/samples/building-architecture.ifc'));
  const file = { name: 'building-architecture.ifc', mimeType: 'application/x-step', buffer };
  await page.locator('#file-input-add').setInputFiles(file);
  await expect.poll(() => page.evaluate(() => {
    const state = globalThis.__ifc_lite_viewer_store__?.getState();
    return { loading: state?.loading, models: state && [...state.models.values()].map(model => ({ name: model.name, parsed: Boolean(model.ifcDataStore) })) };
  }), { timeout: 30000 }).toEqual({ loading: false, models: [
    { name: 'Untitled_Project.ifc', parsed: true }, { name: 'building-architecture.ifc', parsed: true },
  ] });
  const project = await openProjectDialog(page);
  await project.getByRole('combobox').nth(1).selectOption('linked');
  await project.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(page.getByText('Project saved', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await expect(project.getByRole('alert')).toHaveCount(0);

  const reopened = await context.newPage();
  try {
    await reopened.setViewportSize({ width: 1550, height: 980 }); await reopened.goto(new URL('/', page.url()).href);
    let dialog = await openProjectDialog(reopened);
    await dialog.getByRole('button', { name: 'Open project', exact: true }).click();
    await reopened.waitForFunction(() => {
      const state = globalThis.__ifc_lite_viewer_store__?.getState();
      return state?.models.size === 1 && !state.loading;
    }, undefined, { timeout: 30000 });
    // The primary load replaces the ribbon. Reopen its manager if that closed
    // the first dialog; project metadata remains owned by the project service.
    if (!await dialog.isVisible()) dialog = await openProjectDialog(reopened);
    await expect(dialog.getByText('Missing links', { exact: true })).toBeVisible({ timeout: 15000 });
    const different = Buffer.from(buffer.toString('utf8').replace('Building-Architecture.ifc', 'Revised-Architecture.ifc'));
    await dialog.getByLabel('Locate original', { exact: true }).setInputFiles({ ...file, buffer: different });
    await expect(dialog.getByRole('alert')).toContainText('File contents differ');
    expect(await reopened.evaluate(() => globalThis.__ifc_lite_viewer_store__.getState().models.size)).toBe(1);
    await dialog.getByLabel('Locate original', { exact: true }).setInputFiles(file);
    await reopened.waitForFunction(() => {
      const state = globalThis.__ifc_lite_viewer_store__?.getState();
      return state?.models.size === 2 && !state.loading && [...state.models.values()].some(model => model.projectAccess === 'linked' && model.ifcDataStore);
    }, undefined, { timeout: 30000 });
    const refusal = await reopened.evaluate(async () => {
      const state = globalThis.__ifc_lite_viewer_store__.getState(), model = [...state.models.values()].find(item => item.projectAccess === 'linked');
      if (!model?.ifcDataStore) throw new Error('The linked IFC was not loaded');
      const permissionPath = '/src/store/mutation-permission.ts', { dataMutationPermission } = await import(permissionPath);
      const before = state.mutationViews.get(model.id)?.getMutationCount() ?? 0;
      const result = state.setAttribute(model.id, 262, 'Name', 'This write must be refused');
      return { type: model.ifcDataStore.entities.getTypeName(262), permission: dataMutationPermission(state, model.id), result,
        before, after: state.mutationViews.get(model.id)?.getMutationCount() ?? 0 };
    });
    expect(refusal.type).toBe('IfcWall'); expect(refusal.permission).toEqual({ allowed: false, reason: 'project-reference' });
    expect(refusal.result).toBeNull(); expect(refusal.after).toBe(refusal.before);
    await dialog.screenshot({ path: info.outputPath('folder-reconnected-readonly.png') });
  } finally { await reopened.close(); }
});
