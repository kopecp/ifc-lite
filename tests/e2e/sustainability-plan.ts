/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { expect, type Page } from '@playwright/test';
import { createRequire } from 'node:module';

// Use the viewer's own PDF writer. At the calibration below, one page point
// is 2 cm on the floor, so the 10 pt strokes represent 20 cm walls.
function floorPlan(raster: boolean, mixed = false) {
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
    if (mixed) {
      // Raster plan plus a thin CAD guide and embedded annotation exercises
      // mixed-page recognition; the guide is too thin to become a wall.
      pdf.setLineWidth(0.5); pdf.line(30, 30, 570, 30);
      pdf.setFontSize(8); pdf.text('gr. 24 cm', 250, 76);
    }
  } else {
    pdf.setLineWidth(10);
    pdf.rect(80, 60, 440, 280);
    pdf.setFontSize(8);
    pdf.text('gr. 24 cm', 250, 76);
  }
  return { name: 'rectangle.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf.output('arraybuffer')) };
}

export async function reviewPlan(page: Page, raster: boolean, mixed = false) {
  await page.setViewportSize({ width: 1550, height: 980 });
  await page.goto('/');
  const tab = page.getByRole('tab', { name: 'Sustainability', exact: true });
  await tab.click();
  const command = (id: string) => page.locator(`[data-command-id="${id}"]`).first();
  await command('file:new-blank').click();
  await expect(page.getByRole('button', { name: 'PDF on level', exact: true })).toBeEnabled({ timeout: 30000 });
  await command('model:pdf-reference').click();
  await page.getByLabel('Upload appearance source').setInputFiles(floorPlan(raster, mixed));
  const preview = page.getByRole('button', { name: 'Choose calibration landmarks on page' }).locator('img');
  await preview.scrollIntoViewIfNeeded();
  // A DOM click lands on integer CSS pixels. Use the actual sampled
  // distance on the 12 m page so changing panel width or a scrollbar
  // cannot rescale the fixture and obscure an IFC dimension regression.
  const fractions: number[] = [];
  for (const [label, x] of [['Point A', 0.1], ['Point B', 0.9]] as const) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await preview.scrollIntoViewIfNeeded();
    const box = await preview.boundingBox();
    if (!box) throw new Error('Missing PDF preview');
    const pixel = Math.round(box.x + x * box.width);
    fractions.push((pixel - box.x) / box.width);
    await page.mouse.click(pixel, Math.round(box.y + 0.5 * box.height));
  }
  await page.getByLabel('Distance A–B (m)', { exact: true }).fill(String((fractions[1] - fractions[0]) * 12));
  await page.getByRole('button', { name: 'Place reference', exact: true }).click();
  if (raster) await command('model:detect-walls').click();
  else await page.getByRole('button', { name: 'Detect walls', exact: true }).last().click();
  return page.getByRole('region', { name: 'Review wall proposals' });
}
