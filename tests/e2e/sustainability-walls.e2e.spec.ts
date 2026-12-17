/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';

// Use the viewer's own PDF writer. At the calibration below, one page point
// is 2 cm on the floor, so the 10 pt strokes represent 20 cm walls.
function floorPlan(raster: boolean) {
  const { jsPDF } = createRequire(new URL('../../apps/viewer/package.json', import.meta.url))('jspdf');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [600, 400] });
  if (raster) {
    // Image-only PDF, two bands on a noisy page with no vector paths or text.
    const data = new Uint8ClampedArray(600 * 400 * 4).fill(255);
    for (let y = 0; y < 400; y++) for (let x = 0; x < 600; x++) {
      const ink = x >= 60 && x < 540 && ((y >= 60 && y < 72) || (y >= 200 && y < 208));
      const shade = (ink ? 45 : 220) + ((x * 11 + y * 17) % 35);
      data.fill(shade, (600 * y + x) * 4, (600 * y + x) * 4 + 3);
    }
    pdf.addImage({ data, width: 600, height: 400 }, 'RGBA', 0, 0, 600, 400);
  } else {
    pdf.setLineWidth(10);
    pdf.rect(80, 60, 440, 280);
    pdf.setFontSize(8);
    pdf.text('gr. 24 cm', 250, 76);
  }
  return { name: 'rectangle.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf.output('arraybuffer')) };
}

async function reviewPlan(page: Page, raster: boolean) {
  await page.setViewportSize({ width: 1550, height: 980 });
  await page.goto('/');
  const tab = page.getByRole('tab', { name: 'Sustainability', exact: true });
  await tab.click();
  const command = (id: string) => page.locator(`[data-command-id="${id}"]`).first();
  await command('file:new-blank').click();
  await expect(page.getByRole('button', { name: 'PDF on level', exact: true })).toBeEnabled({ timeout: 30000 });
  await command('model:pdf-reference').click();
  await page.getByLabel('Upload appearance source').setInputFiles(floorPlan(raster));
  const preview = page.getByRole('button', { name: 'Choose calibration landmarks on page' }).locator('img');
  await preview.scrollIntoViewIfNeeded();
  const box = await preview.boundingBox();
  if (!box) throw new Error('Missing PDF preview');
  for (const [label, x] of [['Point A', 0.1], ['Point B', 0.9]] as const) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.mouse.click(box.x + x * box.width, box.y + 0.5 * box.height);
  }
  await page.getByLabel('Distance A–B (m)', { exact: true }).fill('9.6');
  await page.getByRole('button', { name: 'Place reference', exact: true }).click();
  if (raster) await command('model:detect-walls').click();
  else await page.getByRole('button', { name: 'Detect walls', exact: true }).last().click();
  return page.getByRole('dialog', { name: 'Review wall proposals' });
}

test('placed PDF → editable wall outlines → IFC walls', async ({ page }, info) => {
  const review = await reviewPlan(page, false);
  await expect(review.getByText('4 of 4 selected')).toBeVisible({ timeout: 15000 });
  await expect(review.locator('polygon')).toHaveCount(4);
  await expect(review.locator('line[stroke-dasharray]')).toHaveCount(4);
  await expect(review.getByText(/× 20 cm/)).toHaveCount(4);
  await expect(review.getByText(/Nearby PDF text · gr. 24 cm/)).toBeVisible();
  await review.screenshot({ path: info.outputPath('wall-proposals.png') });
  await review.getByRole('button', { name: 'Use 24 cm' }).click();
  await expect(review.getByLabel('Thickness (cm)', { exact: true })).toHaveValue('24');
  const end = review.locator('circle').last();
  const start = await end.boundingBox();
  if (!start) throw new Error('Missing selected wall endpoint');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x - 100, start.y);
  await page.mouse.up();
  await expect(review.getByText(/Nearby PDF text/)).toHaveCount(0);
  await review.getByRole('button', { name: 'Reset wall' }).click();
  await expect(review.getByText(/Nearby PDF text/)).toBeVisible();
  await review.getByLabel('Thickness (cm)', { exact: true }).fill('25');
  await review.getByRole('button', { name: 'Apply to selected' }).click();
  await expect(review.getByText(/× 25 cm/)).toHaveCount(4);
  await review.getByLabel('Include wall 2').uncheck();
  await expect(review.getByRole('button', { name: 'Create selected (3)' })).toBeEnabled();
  await review.getByRole('button', { name: 'Accept all (4)' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByText(/IFC walls created · 4/).first()).toBeVisible();
});

test('an image-only drawing lets the user accept a subset of the calibrated proposals', async ({ page }) => {
  const review = await reviewPlan(page, true);
  await expect(review.getByText('2 of 2 selected')).toBeVisible({ timeout: 15000 });
  await expect(review.getByText(/× 24 cm/)).toHaveCount(1);
  await expect(review.getByText(/× 16 cm/)).toHaveCount(1);
  await review.getByLabel('Include wall 1').uncheck();
  await review.getByRole('button', { name: 'Create selected (1)' }).click();
  await expect(page.getByText(/IFC walls created · 1/).first()).toBeVisible();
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
  await canvas.screenshot({ path: info.outputPath('grid-selected.png') });
  const grip = await canvas.locator('[data-plan-handle="move"] rect').boundingBox();
  if (!grip) throw new Error('Missing grid move handle');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 45, grip.y + 55, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await axis.boundingBox())?.x).toBeGreaterThan(label.x + 10);
});
