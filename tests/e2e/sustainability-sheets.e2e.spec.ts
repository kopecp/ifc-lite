/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import type { ViewerState } from '../../apps/viewer/src/store';

declare global { var __ifc_lite_viewer_store__: { getState(): ViewerState }; }

/** Distinct real PDF files use the viewer's own PDF writer. Their different
 * colours and geometry make a wrong-floor screenshot unambiguous. */
function drawing(name: string, upper: boolean) {
  const { jsPDF } = createRequire(new URL('../../apps/viewer/package.json', import.meta.url))('jspdf');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [600, 400] });
  pdf.setDrawColor(upper ? '#164dcc' : '#cc2516');
  pdf.setLineWidth(12);
  pdf.rect(60, 50, 480, 300);
  if (upper) pdf.line(300, 50, 300, 350);
  else pdf.line(60, 200, 540, 200);
  pdf.setFontSize(24);
  pdf.text(name, 100, 130);
  return { name: `${name}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(pdf.output('arraybuffer')) };
}

const command = (page: Page, id: string) => page.locator(`[data-command-id="${id}"]`).first();
const pane = (page: Page) => page.locator('.shell-dock-right [data-sheet-pane]');
const sheets = (page: Page) => page.locator('[data-plan-reference-id]');
const sheet = (page: Page, id: string) => page.locator(`[data-plan-reference-id="${id}"]`);

async function snapshot(page: Page) {
  // Read committed registration data only. All authoring in this test happens
  // through the same buttons, PDF inputs and Plan pointer events as a user.
  return page.evaluate(() => {
    const state = globalThis.__ifc_lite_viewer_store__.getState();
    return {
      sources: state.appearanceSources.map(source => source.id).sort(),
      references: [...state.appearanceReferences.values()].map(reference => ({
        id: reference.id, sourceId: reference.sourceId, assetId: reference.assetId,
        corners: reference.cornersIfcWorld, calibration: reference.calibration,
      })).sort((a, b) => a.id.localeCompare(b.id)),
    };
  });
}

function width(corners: readonly (readonly number[])[]) {
  return Math.hypot(...corners[1].map((value, index) => value - corners[0][index]));
}

async function chooseLevel(editor: Locator, name: string) {
  const select = editor.getByRole('combobox', { name: 'Drawing level', exact: true });
  const option = select.locator('option').filter({ hasText: name });
  await expect(option).toHaveCount(1);
  const value = await option.getAttribute('value');
  if (value === null) throw new Error(`Missing drawing level value for ${name}`);
  await select.selectOption(value);
}

async function activeLevel(page: Page, name: string) {
  await page.locator('[data-plan-header] [data-workspace-storey-chip]').click();
  await page.locator('[data-storey-picker]').getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.locator('[data-plan-header] [data-workspace-storey-chip]')).toContainText(name);
}

async function placeDrawing(page: Page, name: string, upper: boolean, previewScreenshot?: string) {
  const editor = pane(page);
  await chooseLevel(editor, name);
  await editor.getByLabel('Upload appearance source', { exact: true }).setInputFiles(drawing(name, upper));
  const preview = editor.getByRole('button', { name: 'Choose calibration landmarks on page' }).locator('img');
  await expect(preview).toBeVisible();
  if (previewScreenshot) await page.screenshot({ path: previewScreenshot });
  for (const [label, x] of [['Point A', 0.1], ['Point B', 0.9]] as const) {
    await editor.getByRole('button', { name: label, exact: true }).click();
    await preview.scrollIntoViewIfNeeded();
    const box = await preview.boundingBox();
    if (!box) throw new Error('Missing PDF preview');
    await page.mouse.click(box.x + x * box.width, box.y + box.height / 2);
  }
  // Updating the thumbnail must not remount the page controls or move it
  // under the user's pointer. Page and calibration keys share source and page.
  await expect(editor.locator('section[aria-busy]')).toHaveCount(1);
  await editor.getByLabel('Distance A–B (m)', { exact: true }).fill('9.6');
  await editor.getByRole('button', { name: 'Place reference', exact: true }).click();
}

async function fitPlan(page: Page) {
  await page.getByRole('button', { name: 'Fit the plan to the view', exact: true }).click();
}

async function renderedInk(page: Page) {
  return page.locator('canvas[data-plan-layer="references"]').evaluate(element => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('Missing PDF bitmap canvas');
    const context = element.getContext('2d');
    if (!context) throw new Error('Missing PDF bitmap context');
    const pixels = context.getImageData(0, 0, element.width, element.height).data;
    let red = 0, blue = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const r = pixels[index], g = pixels[index + 1], b = pixels[index + 2];
      if (pixels[index + 3] < 20) continue;
      if (r > 100 && r > b * 1.6 && g < r * 0.8) red++;
      if (b > 100 && b > r * 1.6 && g < b * 0.8) blue++;
    }
    return { red: red > 100, blue: blue > 100 };
  });
}

async function sheetPoints(page: Page, id: string) {
  return sheet(page, id).evaluate(element => {
    if (!(element instanceof SVGPolygonElement)) throw new Error('Missing projected PDF quadrilateral');
    const matrix = element.getScreenCTM();
    if (!matrix || element.points.numberOfItems !== 4) throw new Error('Invalid PDF projection');
    return Array.from({ length: 4 }, (_, index) => {
      const point = element.points.getItem(index);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      return { x: screen.x, y: screen.y };
    });
  });
}

async function clickSheet(page: Page, id: string) {
  const points = await sheetPoints(page, id);
  // The polygon describes the sheet but the main SVG owns pointer events.
  // A real click exercises its entity/grid/reference hit-test priority.
  await page.mouse.click(points.reduce((sum, point) => sum + point.x, 0) / 4,
    points.reduce((sum, point) => sum + point.y, 0) / 4);
}

async function dragSheetHandles(page: Page, id: string) {
  const before = await sheetPoints(page, id);
  const move = await page.locator('[data-plan-reference-handle="move"]').boundingBox();
  if (!move) throw new Error('Missing drawing move handle');
  const start = { x: move.x + move.width / 2, y: move.y + move.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 45, start.y - 25, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => {
    const after = await sheetPoints(page, id);
    return Math.max(...after.map((point, index) => Math.hypot(point.x - before[index].x - 45, point.y - before[index].y + 25)));
  }).toBeLessThan(1);

  // The preceding two-point calibration anchored A one quarter across the
  // sheet's midline. A pointer orbit around that point must rotate by 30°.
  const points = await sheetPoints(page, id);
  const pivot = {
    x: (points[0].x + points[3].x) * 0.375 + (points[1].x + points[2].x) * 0.125,
    y: (points[0].y + points[3].y) * 0.375 + (points[1].y + points[2].y) * 0.125,
  };
  const rotation = pane(page).getByLabel('Rotation (°)', { exact: true });
  const initialAngle = Number(await rotation.inputValue());
  const handle = await page.locator('[data-plan-reference-handle="rotate"]').boundingBox();
  if (!handle) throw new Error('Missing drawing rotation handle');
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  const dx = x - pivot.x, dy = y - pivot.y, angle = Math.PI / 6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(pivot.x + dx * Math.cos(angle) - dy * Math.sin(angle),
    pivot.y + dx * Math.sin(angle) + dy * Math.cos(angle), { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs(Math.abs(Number(await rotation.inputValue()) - initialAngle) - 30)).toBeLessThan(0.2);
  const rotated = await sheetPoints(page, id);
  const beforeEdge = { x: points[1].x - points[0].x, y: points[1].y - points[0].y };
  const afterEdge = { x: rotated[1].x - rotated[0].x, y: rotated[1].y - rotated[0].y };
  const turned = Math.atan2(beforeEdge.x * afterEdge.y - beforeEdge.y * afterEdge.x,
    beforeEdge.x * afterEdge.x + beforeEdge.y * afterEdge.y) * 180 / Math.PI;
  expect(Math.abs(turned)).toBeCloseTo(30, 1);
}

test('two PDFs stay on their levels and Plan editing preserves identity, calibration and cancelled changes', async ({ page }, info) => {
  await page.setViewportSize({ width: 1550, height: 980 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Sustainability', exact: true }).click();
  await command(page, 'file:new-blank').click();
  await expect(command(page, 'model:levels')).toBeEnabled({ timeout: 30000 });
  await command(page, 'model:levels').click();
  const manager = page.locator('[data-storey-manager]');
  await expect(manager.locator('[data-storey-row]')).toHaveCount(1);
  const firstName = manager.locator('[data-storey-field="name"]').first();
  await firstName.fill('Ground QA');
  await firstName.press('Enter');
  await manager.getByRole('button', { name: 'Add storey above', exact: true }).click();
  await expect(manager.locator('[data-storey-row]')).toHaveCount(2);
  const upperName = manager.locator('[data-storey-field="name"]').first();
  await upperName.fill('Upper QA');
  await upperName.press('Enter');
  const upperElevation = Number(await manager.locator('[data-storey-field="elevation"]').first().inputValue());
  expect(upperElevation).toBeGreaterThan(0);

  await command(page, 'model:pdf-reference').click();
  await placeDrawing(page, 'Ground QA', false, info.outputPath('first-pdf-before-placement.png'));
  await expect.poll(async () => (await snapshot(page)).references.length).toBe(1);
  const ground = (await snapshot(page)).references[0];
  await pane(page).getByRole('button', { name: 'Add drawing', exact: true }).click();
  await placeDrawing(page, 'Upper QA', true);
  await expect.poll(async () => (await snapshot(page)).references.length).toBe(2);
  const original = await snapshot(page);
  const upper = original.references.find(reference => reference.id !== ground.id);
  if (!upper) throw new Error('Second PDF was not registered');
  expect(upper.sourceId).not.toBe(ground.sourceId);
  expect(upper.assetId).not.toBe(ground.assetId);
  expect(ground.corners.every(corner => Math.abs(corner[2]) < 1e-6)).toBe(true);
  expect(upper.corners.every(corner => Math.abs(corner[2] - upperElevation) < 1e-6)).toBe(true);

  await page.locator('[aria-label="Plan"]:visible').first().click();
  await activeLevel(page, 'Ground QA');
  await fitPlan(page);
  await expect(sheets(page)).toHaveCount(1);
  await expect(sheet(page, ground.id)).toBeVisible();
  await expect.poll(() => renderedInk(page)).toEqual({ red: true, blue: false });
  await page.screenshot({ path: info.outputPath('ground-only.png') });
  await activeLevel(page, 'Upper QA');
  await fitPlan(page);
  await expect(sheets(page)).toHaveCount(1);
  await expect(sheet(page, upper.id)).toBeVisible();
  await expect.poll(() => renderedInk(page)).toEqual({ red: false, blue: true });
  await page.screenshot({ path: info.outputPath('upper-only.png') });

  // A Plan click must reopen this exact persisted record without a file input.
  await clickSheet(page, upper.id);
  const editor = pane(page);
  await expect(editor.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
  await chooseLevel(editor, 'Ground QA');
  await editor.getByLabel('Rotation (°)', { exact: true }).fill('30');
  const scale = editor.getByLabel('Scale (%)', { exact: true });
  await scale.fill('0');
  await expect(scale).toHaveAccessibleDescription('Enter a number greater than zero.');
  await expect(editor.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await scale.fill('150');
  await expect(scale).toHaveAccessibleDescription('');
  await page.screenshot({ path: info.outputPath('sheet-editor-move-rotate-scale.png') });
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).references.find(reference => reference.id === upper.id)?.corners[0][2]).toBe(0);
  const moved = await snapshot(page), updated = moved.references.find(reference => reference.id === upper.id);
  if (!updated) throw new Error('Editing replaced the reference ID');
  expect(moved.sources).toEqual(original.sources);
  expect(moved.references.map(reference => reference.id)).toEqual(original.references.map(reference => reference.id));
  expect(updated.sourceId).toBe(upper.sourceId);
  expect(updated.assetId).toBe(upper.assetId);
  expect(width(updated.corners) / width(upper.corners)).toBeCloseTo(1.5, 5);
  const delta = updated.corners[1].map((value, index) => value - updated.corners[0][index]);
  expect(Math.atan2(delta[1], delta[0]) * 180 / Math.PI).toBeCloseTo(30, 5);
  await activeLevel(page, 'Upper QA');
  await expect(sheets(page)).toHaveCount(0);
  await activeLevel(page, 'Ground QA');
  await fitPlan(page);
  await expect(sheets(page)).toHaveCount(2);

  await clickSheet(page, upper.id);
  await chooseLevel(editor, 'Upper QA');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await activeLevel(page, 'Upper QA');
  await fitPlan(page);
  await expect(sheets(page)).toHaveCount(1);

  // The points span half the sheet width. A measured 6 m must therefore
  // produce a 12 m sheet, independently of its prior 150% size or rotation.
  await clickSheet(page, upper.id);
  await editor.getByRole('button', { name: 'Pick two points on plan', exact: true }).click();
  const points = await sheetPoints(page, upper.id);
  const left = { x: (points[0].x + points[3].x) / 2, y: (points[0].y + points[3].y) / 2 };
  const right = { x: (points[1].x + points[2].x) / 2, y: (points[1].y + points[2].y) / 2 };
  for (const fraction of [0.25, 0.75]) {
    await page.mouse.click(left.x + fraction * (right.x - left.x), left.y + fraction * (right.y - left.y));
  }
  await editor.getByLabel('Measured distance (m)', { exact: true }).fill('6');
  await page.screenshot({ path: info.outputPath('sheet-editor-two-point-calibration.png') });
  await editor.getByRole('button', { name: 'Apply calibration', exact: true }).click();
  await page.screenshot({ path: info.outputPath('sheet-editor-calibrated-preview.png') });
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect.poll(async () => {
    const calibrated = (await snapshot(page)).references.find(reference => reference.id === upper.id);
    return calibrated ? Math.abs(width(calibrated.corners) - 12) : Infinity;
  }).toBeLessThan(0.02);
  const saved = await snapshot(page);
  expect(saved.sources).toEqual(original.sources);
  expect(saved.references.map(reference => reference.id)).toEqual(original.references.map(reference => reference.id));
  for (let attempt = 0; attempt < 2; attempt++) {
    await clickSheet(page, upper.id);
    if (attempt === 1) {
      await dragSheetHandles(page, upper.id);
      expect((await snapshot(page)).references).toEqual(saved.references);
      await page.screenshot({ path: info.outputPath('sheet-handles-dragged-before-cancel.png') });
    }
    await chooseLevel(editor, 'Ground QA');
    await editor.getByLabel('Rotation (°)', { exact: true }).fill('75');
    await editor.getByLabel('Scale (%)', { exact: true }).fill('80');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await snapshot(page)).toEqual(saved);
    await expect(page.locator('[data-plan-header] [data-workspace-storey-chip]')).toContainText('Upper QA');
    await expect(sheet(page, upper.id)).toBeVisible();
  }
  await page.screenshot({ path: info.outputPath('edited-upper-cancelled-repeat.png') });
});

test('a PDF can be calibrated on the full plan on first upload and edited after reopening the project ZIP', async ({ page, browser }, info) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Sustainability', exact: true }).click();
  await command(page, 'file:new-blank').click();
  await command(page, 'model:pdf-reference').click();
  const panel = pane(page);
  await panel.getByLabel('Upload appearance source').setInputFiles(drawing('Plan only', false));
  const place = panel.getByRole('button', { name: 'Place reference', exact: true });
  const pick = panel.getByRole('button', { name: 'Pick two points on plan' });
  await pick.click();
  await page.keyboard.press('Escape');
  await expect(pick).toBeVisible();
  await pick.click();
  await expect(place).toBeDisabled();
  expect((await snapshot(page)).references).toHaveLength(0);
  const draft = await sheets(page).getAttribute('data-plan-reference-id');
  if (!draft) throw new Error('Unmeasured page is missing from Plan');
  const corners = await sheetPoints(page, draft);
  const x = corners[0].x, y = (corners[0].y + corners[3].y) / 2;
  for (const fraction of [0.2, 0.8]) await page.mouse.click(x + fraction * (corners[1].x - x), y);
  await expect(panel.getByLabel('Measured distance (m)')).toBeFocused();
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await place.click();
  await expect.poll(async () => (await snapshot(page)).references.length).toBe(1);
  const original = (await snapshot(page)).references[0];
  expect(Math.abs(width(original.corners) - 15)).toBeLessThan(0.05);

  await page.getByRole('tab', { name: 'File', exact: true }).click();
  await command(page, 'file:working-project').click();
  const [download] = await Promise.all([page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download project ZIP', exact: true }).click()]);
  const path = info.outputPath('plan-calibration.ifclite.zip');
  await download.saveAs(path);
  const clean = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  try {
    const next = await clean.newPage();
    await next.goto(new URL('/', page.url()).href);
    await next.getByRole('tab', { name: 'File', exact: true }).click();
    await command(next, 'file:working-project').click();
    await next.getByLabel('Open project ZIP').setInputFiles(path);
    await expect.poll(async () => (await snapshot(next)).references.length, { timeout: 30000 }).toBe(1);
    await next.getByRole('tab', { name: 'Sustainability', exact: true }).click();
    await command(next, 'model:pdf-reference').click();
    await expect(sheet(next, original.id)).toBeVisible();
    await fitPlan(next);
    await clickSheet(next, original.id);
    await pane(next).getByLabel('Scale (%)', { exact: true }).fill('80');
    await pane(next).getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect.poll(async () => width((await snapshot(next)).references[0].corners)).toBeCloseTo(width(original.corners) * 0.8, 4);
    const saved = (await snapshot(next)).references[0];
    expect(saved.assetId).toBe(original.assetId);
    expect(saved.id).toBe(original.id);
    await next.screenshot({ path: info.outputPath('plan-reopened.png') });
  } finally { await clean.close(); }
});
