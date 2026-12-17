/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test } from '@playwright/test';
import { reviewPlan } from './sustainability-plan';

test('placed PDF → editable wall outlines → IFC walls', async ({ page }, info) => {
  const review = await reviewPlan(page, false);
  const drawing = page.locator('[data-plan-layer="wall-review"]');
  await expect(review.getByText('0 of 4 selected')).toBeVisible({ timeout: 15000 });
  await expect(review.locator('[data-wall-recognition-method="vector"]')).toBeVisible();
  await expect(drawing.locator('polygon')).toHaveCount(4);
  await expect(drawing.locator('line[stroke-dasharray]')).toHaveCount(4);
  await expect(review.getByText(/× 20 cm/)).toHaveCount(4);
  await review.getByText('Recognized text (1)').click();
  await review.getByRole('button', { name: /PDF · gr. 24 cm/ }).click();
  await review.screenshot({ path: info.outputPath('wall-proposals.png') });
  await review.getByRole('button', { name: 'Set selected to 24 cm' }).click();
  await expect(review.getByLabel('Thickness (cm)', { exact: true })).toHaveValue('24');
  const end = drawing.locator('circle').last();
  const start = await end.boundingBox();
  if (!start) throw new Error('Missing selected wall endpoint');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x - 100, start.y);
  await page.mouse.up();
  await expect(review.getByText(/8.80 m × 24 cm/)).toHaveCount(0);
  await review.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(review.getByText(/8.80 m × 24 cm/)).toHaveCount(1);
  await review.getByRole('button', { name: 'Select all', exact: true }).click();
  await review.getByLabel('Thickness (cm)', { exact: true }).fill('25');
  await expect(review.getByText(/× 25 cm/)).toHaveCount(4);
  await review.getByLabel('Include wall 2').uncheck();
  await expect(review.getByRole('button', { name: 'Create included (3)' })).toBeEnabled();
  await review.getByRole('button', { name: 'Create selected (4)' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByText(/IFC walls created · 4/).first()).toBeVisible();
});

test('an image-only drawing lets the user accept a subset of the calibrated proposals', async ({ page }) => {
  const review = await reviewPlan(page, true);
  await expect(review.getByText('0 of 2 selected')).toBeVisible({ timeout: 15000 });
  await expect(review.locator('[data-wall-recognition-method="raster"]')).toBeVisible();
  await expect(review.getByText(/× 24 cm/)).toHaveCount(1);
  await expect(review.getByText(/× 16 cm/)).toHaveCount(1);
  await review.getByLabel('Include wall 1').uncheck();
  await review.getByRole('button', { name: 'Create included (1)' }).click();
  await expect(page.getByText(/IFC walls created · 1/).first()).toBeVisible();
});

test('a calibrated page supports opt-in local inference and scanned text', async ({ page }) => {
  test.skip(process.env.IFC_LITE_AI_E2E !== '1', 'Requires local analysis and D-FINE weights.');
  const review = await reviewPlan(page, true, true);
  await review.getByText('Detection settings').click();
  await review.getByLabel(/Enhance with local AI/).check();
  const detection = page.waitForResponse(response => response.url().includes('/v1/ai?') && response.request().method() === 'POST');
  await review.getByRole('button', { name: 'Run again' }).click();
  const ai = await detection;
  expect(ai.ok()).toBe(true);
  const result = await ai.json();
  expect(['cpu', 'gpu']).toContain(result.runtime.device);
  await expect(review.getByText(/DirectML GPU backbone used|CPU inference used|CUDA GPU used/).first()).toBeVisible();
  await review.getByText(/Recognized text/).click();
  const ocr = page.waitForResponse(response => response.url().includes('/v1/ocr?') && response.request().method() === 'POST');
  await review.getByLabel('Read scanned text with local OCR').check();
  expect((await ocr).ok()).toBe(true);
  await expect(review.getByRole('button', { name: /OCR · .*24/ }).first()).toBeVisible();
});

test('wall sketch uses the main Plan camera, typed dimensions and Escape keeps the editor open', async ({ page }) => {
  const review = await reviewPlan(page, false);
  await expect(review.getByText('0 of 4 selected')).toBeVisible({ timeout: 15000 });
  await review.getByRole('button', { name: 'Select all', exact: true }).click();
  await review.getByRole('button', { name: 'Delete', exact: true }).click();
  await review.getByRole('button', { name: 'Draw (D)', exact: true }).click();
  const canvas = page.locator('[data-plan-canvas]:visible'), drawing = canvas.locator('[data-plan-layer="wall-review"]');
  await expect(canvas).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Review wall proposals' })).toHaveCount(0);
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Missing main Plan canvas');
  expect(box.width).toBeGreaterThan(700);
  const x = box.x + box.width * 0.4, y = box.y + box.height * 0.5;
  await page.mouse.click(x, y); await page.mouse.move(x + 120, y);
  await expect(drawing.locator('[data-wall-preview]')).toHaveCount(1);
  await drawing.getByRole('button', { name: 'Length (m)', exact: true }).click();
  const length = drawing.getByRole('textbox', { name: 'Length (m)' });
  await length.pressSequentially('1,25'); await length.press('Enter');
  await expect(review.getByText(/1.25 m × 20 cm/)).toHaveCount(1);
  await page.mouse.move(x + 120, y + 100);
  await expect(drawing.locator('[data-wall-preview]')).toHaveCount(1);
  await page.keyboard.press('w');
  const width = drawing.getByRole('textbox', { name: 'Thickness (cm)' });
  await width.pressSequentially('32'); await width.press('Enter');
  await page.keyboard.type('2,15');
  await expect(length).toHaveValue('2,15');
  await length.press('Enter');
  await expect(review.getByText(/2.15 m × 32 cm/)).toHaveCount(1);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await expect(drawing.locator('[data-wall-preview]')).toHaveCount(0);
  await expect(review).toBeVisible();
  const transform = await drawing.locator(':scope > g[transform]').getAttribute('transform');
  await page.mouse.move(x, y); await page.mouse.wheel(0, -250);
  await expect.poll(() => drawing.locator(':scope > g[transform]').getAttribute('transform')).not.toBe(transform);
  await review.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(drawing.locator('[data-wall-id]')).toHaveCount(1);
  await review.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(drawing.locator('[data-wall-id]')).toHaveCount(2);
});

test('Plan accepts typed grid spacing and selects an axis by its label', async ({ page }, info) => {
  await page.setViewportSize({ width: 1550, height: 980 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Sustainability', exact: true }).click();
  await page.locator('[data-command-id="file:new-blank"]').first().click();
  await page.locator('[data-command-id="tool:grid"]').first().click();
  await page.locator('[aria-label="Plan"]:visible').first().click({ timeout: 10000 });
  const fields = page.locator('[data-plan-grid-fields]');
  const canvas = page.locator('[data-plan-canvas]:visible').first();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Missing floor plan');
  const x = box.x + box.width * 0.4, y = box.y + box.height * 0.65;
  await fields.getByRole('spinbutton', { name: 'U spacing' }).press('Enter');
  for (const value of ['4', '2', '10', '6']) {
    const input = fields.locator('input');
    await input.fill(value);
    await input.press(value === '6' ? 'Enter' : 'Tab');
  }
  await page.mouse.click(x, y);
  await page.mouse.move(x + 170, y - 120);
  await expect(canvas.locator('[data-plan-grid-dimension="U"]')).toHaveCount(3);
  await page.mouse.click(x + 170, y - 120);
  await expect(canvas.locator('[data-plan-grid-axis]')).toHaveCount(8);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Fit the plan to the view' }).first().click();
  const axis = canvas.locator('[data-plan-grid-axis] circle').nth(2);
  const label = await axis.boundingBox();
  if (!label) throw new Error('Missing grid label');
  await page.mouse.click(label.x + label.width / 2, label.y + label.height / 2);
  await expect(canvas.locator('[data-plan-grid-selected]')).toHaveCount(8);
  await expect(canvas.locator('[data-plan-handle="move"]')).toHaveCount(1);
  await expect(canvas.locator('[data-plan-grid-dimension="U"]')).toHaveCount(3);
  const bays = canvas.locator('[data-plan-grid-dimension="U"]');
  await bays.first().getByRole('button').click();
  const spacing = bays.first().getByRole('textbox');
  await spacing.fill('3,5');
  await spacing.press('Enter');
  await expect(canvas.getByRole('alert')).toHaveCount(0);
  await expect(bays.getByRole('button')).toHaveText(['3.5 m', '4.5 m', '2 m']);
  await canvas.screenshot({ path: info.outputPath('grid-selected.png') });
  const grip = await canvas.locator('[data-plan-handle="move"] rect').boundingBox();
  if (!grip) throw new Error('Missing grid move handle');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 45, grip.y + 55, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await axis.boundingBox())?.x).toBeGreaterThan(label.x + 10);
});
