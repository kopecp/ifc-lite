/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectWalls, type DetectedWall, type DetectionInput } from './detect-walls';

type Shape = Pick<DetectedWall, 'a' | 'b' | 'thickness'>;
type Settings = Partial<Omit<DetectionInput, 'rgba' | 'width' | 'height'>>;

function raster(width = 256, height = 256, settings: Settings = {}): DetectionInput {
  return {
    rgba: new Uint8ClampedArray(width * height * 4).fill(255), width, height,
    metresPerPixel: 0.01, minLength: 0.4, minThickness: 0.06, maxThickness: 0.3,
    threshold: 128, ...settings,
  };
}

/** Exact synthetic raster rectangles state the geometric invariant being tested. */
function paint(input: DetectionInput, x: number, y: number, width: number, height: number, gray = 0, alpha = 255): void {
  assert.ok(x >= 0 && y >= 0 && x + width <= input.width && y + height <= input.height, 'fixture stays inside the page');
  for (let row = y; row < y + height; row++) {
    for (let column = x; column < x + width; column++) {
      input.rgba.set([gray, gray, gray, alpha], (row * input.width + column) * 4);
    }
  }
}

function shapes(walls: readonly Shape[]): Shape[] {
  return walls.map(({ a, b, thickness }) => ({ a, b, thickness })).sort((a, b) =>
    a.a[1] - b.a[1] || a.a[0] - b.a[0] || a.b[1] - b.b[1] || a.b[0] - b.b[0]);
}

/** Diagonal masonry infill with independent outside finish lines. */
function hatchedWall(input: DetectionInput, horizontal: boolean, lo: number, hi: number, first: number, last: number): void {
  for (let across = first; across <= last; across++) {
    for (let along = lo; along < hi; along++) {
      if (across === first || across === last || across === first + 3 || across === last - 3
        || (across > first + 3 && across < last - 3 && (along + across) % 9 === 0)) {
        paint(input, horizontal ? along : across, horizontal ? across : along, 1, 1);
      }
    }
  }
}

function expectWalls(input: DetectionInput, expected: Shape[]): DetectedWall[] {
  const result = detectWalls(input);
  assert.equal(result.truncated, false, 'small fixtures must complete without reaching a work limit');
  assert.deepEqual(shapes(result.walls), shapes(expected));
  for (const wall of result.walls) {
    assert.ok(Number.isFinite(wall.score) && wall.score >= 0 && wall.score <= 1, 'confidence is finite and normalized');
  }
  return result.walls;
}

describe('Sustainability raster wall proposals', () => {
  for (const horizontal of [true, false]) {
    it(`measures a pale ${horizontal ? 'horizontal' : 'vertical'} masonry core across one interrupted face`, () => {
      // 22 px/m. Both rows of the dark anti-aliased stroke exceed the 6 cm
      // minimum. Every diagonal is too pale to survive the linework threshold.
      const input = raster(256, 256, { metresPerPixel: 1 / 22, minLength: .8, maxThickness: .6, threshold: 165 });
      for (let x = 20; x < 220; x++) {
        for (let y = 40; y <= 52; y++) {
          if (y === 52 && x >= 106 && x < 121) continue;
          const value = y <= 41 || y === 52 ? 104 : [244, 224, 184, 232][(x + y) % 4];
          paint(input, horizontal ? x : y, horizontal ? y : x, 1, 1, value);
        }
      }
      const shape = (lo: number, hi: number): Shape => horizontal
        ? { a: [lo, 46.75], b: [hi, 46.75], thickness: 11.5 * input.metresPerPixel }
        : { a: [46.75, lo], b: [46.75, hi], thickness: 11.5 * input.metresPerPixel };
      expectWalls(input, [shape(20, 220)]);
      // When both faces stop, the gap is an opening even with identical
      // aligned runs on both sides.
      if (horizontal) paint(input, 106, 40, 15, 13, 255);
      else paint(input, 40, 106, 13, 15, 255);
      expectWalls(input, [shape(20, 106), shape(121, 220)]);
    });
  }

  it('ignores a flight of stair treads but keeps an adjacent real partition', () => {
    const input = raster(256, 256, { metresPerPixel: 1 / 22, minLength: .8, maxThickness: .6, threshold: 165 });
    for (let i = 0; i < 10; i++) paint(input, 20, 40 + i * 6, 28, 1, i < 4 ? 181 : 79);
    paint(input, 77, 40, 100, 4, 80);
    expectWalls(input, [{ a: [77, 42], b: [177, 42], thickness: 4 / 22 }]);
  });

  for (const horizontal of [true, false]) {
    it(`uses the full ${horizontal ? 'horizontal' : 'vertical'} hatched core and finish faces instead of narrow finish strips`, () => {
      const input = raster(256, 256, { minThickness: 0.02, maxThickness: 0.4 });
      hatchedWall(input, horizontal, 20, 220, 40, 70);
      expectWalls(input, [horizontal
        ? { a: [20, 55.5], b: [220, 55.5], thickness: 0.3 }
        : { a: [55.5, 20], b: [55.5, 220], thickness: 0.3 }]);
    });
  }

  it('keeps neighbouring hatched walls separate across a white gap', () => {
    const input = raster(256, 256, { minThickness: 0.02, maxThickness: 0.8 });
    hatchedWall(input, true, 20, 220, 30, 50);
    hatchedWall(input, true, 20, 220, 80, 100);
    expectWalls(input, [
      { a: [20, 40.5], b: [220, 40.5], thickness: 0.2 },
      { a: [20, 90.5], b: [220, 90.5], thickness: 0.2 },
    ]);
  });

  it('does not interpret stair treads between rails as diagonal masonry infill', () => {
    const input = raster(256, 256, { minThickness: 0.02, maxThickness: 0.4 });
    for (const y of [40, 43, 67, 70]) paint(input, 20, y, 200, 1);
    for (let x = 25; x < 220; x += 9) paint(input, x, 44, 1, 23);
    expectWalls(input, [
      { a: [20, 42], b: [220, 42], thickness: 0.03 },
      { a: [20, 69], b: [220, 69], thickness: 0.03 },
    ]);
  });

  for (const horizontal of [true, false]) {
    it(`locates a filled ${horizontal ? 'horizontal' : 'vertical'} band in pixels and measures its metric thickness`, () => {
      const input = raster();
      paint(input, horizontal ? 20 : 40, horizontal ? 40 : 20, horizontal ? 180 : 10, horizontal ? 10 : 180);
      const expected: Shape = horizontal
        ? { a: [20, 45], b: [200, 45], thickness: 0.1 }
        : { a: [45, 20], b: [45, 200], thickness: 0.1 };
      expectWalls(input, [expected]);
      expectWalls({ ...input, metresPerPixel: 0.02 }, [{ ...expected, thickness: 0.2 }]);
      expectWalls({ ...input, metresPerPixel: 0.04 }, []);
    });

    it(`derives one axis from a pair of thin ${horizontal ? 'horizontal' : 'vertical'} outline strokes`, () => {
      const input = raster();
      for (const position of [40, 50]) {
        paint(input, horizontal ? 20 : position, horizontal ? position : 20, horizontal ? 180 : 1, horizontal ? 1 : 180);
      }
      expectWalls(input, [horizontal
        ? { a: [20, 45.5], b: [200, 45.5], thickness: 0.1 }
        : { a: [45.5, 20], b: [45.5, 200], thickness: 0.1 }]);
    });
  }

  it('joins a filled rectangular perimeter into four connected centre lines', () => {
    const input = raster();
    paint(input, 20, 20, 180, 10);
    paint(input, 20, 190, 180, 10);
    paint(input, 20, 20, 10, 180);
    paint(input, 190, 20, 10, 180);
    expectWalls(input, [
      { a: [25, 25], b: [195, 25], thickness: 0.1 },
      { a: [25, 195], b: [195, 195], thickness: 0.1 },
      { a: [25, 25], b: [25, 195], thickness: 0.1 },
      { a: [195, 25], b: [195, 195], thickness: 0.1 },
    ]);
  });

  it('extends the paired axes of an unfilled rectangular perimeter to shared corners', () => {
    const input = raster();
    for (const [low, high] of [[20, 200], [30, 190]]) {
      paint(input, low, low, high - low, 1);
      paint(input, low, high - 1, high - low, 1);
      paint(input, low, low, 1, high - low);
      paint(input, high - 1, low, 1, high - low);
    }
    expectWalls(input, [
      { a: [25.5, 25.5], b: [194.5, 25.5], thickness: 0.1 },
      { a: [25.5, 194.5], b: [194.5, 194.5], thickness: 0.1 },
      { a: [25.5, 25.5], b: [25.5, 194.5], thickness: 0.1 },
      { a: [194.5, 25.5], b: [194.5, 194.5], thickness: 0.1 },
    ]);
  });

  it('trims an L corner to its axis intersection without shortening its free ends', () => {
    const input = raster();
    paint(input, 20, 20, 180, 10);
    paint(input, 20, 20, 10, 180);
    expectWalls(input, [
      { a: [25, 25], b: [200, 25], thickness: 0.1 },
      { a: [25, 25], b: [25, 200], thickness: 0.1 },
    ]);
  });

  it('joins the stem of a T to the continuing wall without trimming the crossbar', () => {
    const input = raster();
    paint(input, 20, 40, 200, 10);
    paint(input, 110, 40, 10, 160);
    expectWalls(input, [
      { a: [20, 45], b: [220, 45], thickness: 0.1 },
      { a: [115, 45], b: [115, 200], thickness: 0.1 },
    ]);
  });

  it('preserves a clear gap between nearby perpendicular walls instead of inventing a T junction', () => {
    const input = raster();
    paint(input, 20, 40, 100, 10);
    paint(input, 110, 60, 10, 140);
    expectWalls(input, [
      { a: [20, 45], b: [120, 45], thickness: 0.1 },
      { a: [115, 60], b: [115, 200], thickness: 0.1 },
    ]);
  });

  it('handles two adjacent outline pairs without duplicate or intervening phantom walls', () => {
    const input = raster();
    for (const y of [20, 30, 40, 50]) paint(input, 20, y, 180, 1);
    expectWalls(input, [
      { a: [20, 25.5], b: [200, 25.5], thickness: 0.1 },
      { a: [20, 45.5], b: [200, 45.5], thickness: 0.1 },
    ]);
  });

  it('refuses pairs below or above the configured physical thickness range', () => {
    for (const separation of [3, 40]) {
      const input = raster();
      paint(input, 20, 40, 180, 1);
      paint(input, 20, 40 + separation, 180, 1);
      expectWalls(input, []);
    }
  });

  it('requires longitudinal overlap before treating parallel marks as a wall', () => {
    const input = raster();
    paint(input, 20, 40, 80, 1);
    paint(input, 120, 50, 80, 1);
    expectWalls(input, []);
  });

  it('bridges a one-pixel dropout but retains a two-pixel opening at the same calibration', () => {
    const input = raster();
    paint(input, 20, 40, 180, 10);
    paint(input, 100, 40, 1, 10, 255);
    expectWalls(input, [{ a: [20, 45], b: [200, 45], thickness: 0.1 }]);
    paint(input, 101, 40, 1, 10, 255);
    expectWalls(input, [
      { a: [20, 45], b: [100, 45], thickness: 0.1 },
      { a: [102, 45], b: [200, 45], thickness: 0.1 },
    ]);
  });

  it('bounds dropout bridging to three pixels even for thick walls', () => {
    const input = raster(320, 140, { minThickness: 0.2 });
    paint(input, 20, 40, 280, 24);
    paint(input, 160, 40, 3, 24, 255);
    expectWalls(input, [{ a: [20, 52], b: [300, 52], thickness: 0.24 }]);
    paint(input, 163, 40, 1, 24, 255);
    expectWalls(input, [
      { a: [20, 52], b: [160, 52], thickness: 0.24 },
      { a: [164, 52], b: [300, 52], thickness: 0.24 },
    ]);
  });

  it('tolerates a missing transverse row and isolated scan noise while lowering confidence', () => {
    const input = raster();
    paint(input, 20, 40, 180, 10);
    const expected: Shape[] = [{ a: [20, 45], b: [200, 45], thickness: 0.1 }];
    const clean = expectWalls(input, expected);
    paint(input, 20, 45, 180, 1, 255);
    for (let x = 10; x < 240; x += 17) paint(input, x, 90 + x % 13, 1, 1);
    const noisy = expectWalls(input, expected);
    assert.ok(noisy[0].score < clean[0].score, 'less raster support lowers the proposal score');
  });

  it('suppresses isolated annotation strokes, glyph-sized fragments and short blocks', () => {
    const input = raster();
    paint(input, 20, 20, 180, 1);
    paint(input, 20, 80, 30, 10);
    for (let x = 20; x < 210; x += 12) paint(input, x, 140, 4, 7);
    expectWalls(input, []);
  });

  it('applies the gray threshold after compositing alpha onto white', () => {
    const input = raster();
    paint(input, 20, 20, 180, 10, 0, 0);
    paint(input, 20, 60, 180, 10, 0, 64);
    paint(input, 20, 100, 180, 10, 0, 128);
    paint(input, 20, 140, 180, 10, 190);
    expectWalls(input, [{ a: [20, 105], b: [200, 105], thickness: 0.1 }]);
    expectWalls({ ...input, threshold: 200 }, [
      { a: [20, 65], b: [200, 65], thickness: 0.1 },
      { a: [20, 105], b: [200, 105], thickness: 0.1 },
      { a: [20, 145], b: [200, 145], thickness: 0.1 },
    ]);
  });

  it('returns no wall for a blank page even at threshold 255', () => {
    expectWalls(raster(200, 10, { threshold: 255 }), []);
  });

  it('reports the proposal limit on a raster with more than 200 separate walls', () => {
    const input = raster(128, 1400, { minThickness: 0.02, maxThickness: 0.04 });
    for (let i = 0; i < 220; i++) paint(input, 20, 10 + i * 6, 80, 2);
    const result = detectWalls(input);
    assert.equal(result.walls.length, 200);
    assert.equal(result.truncated, true);
    assert.equal(new Set(result.walls.map(wall => wall.a[1])).size, 200);
    for (const wall of result.walls) {
      assert.deepEqual(wall.a, [20, wall.b[1]]);
      assert.equal(wall.b[0], 100);
      assert.equal(wall.thickness, 0.02);
      assert.ok(wall.a[1] >= 11 && wall.a[1] <= 1325);
    }
  });

  it('still finds a vertical wall when horizontal hatch noise exhausts its pairing budget', () => {
    // The short hatch strokes are long enough to inspect but too short to
    // represent walls in this thickness range. Their numerous potential pairs
    // must not consume the work reserved for the other orientation.
    const input = raster(512, 3072, { minThickness: 0.8, maxThickness: 8 });
    for (let i = 0; i < 1000; i++) paint(input, 10, 10 + i * 3, 100, 1);
    paint(input, 300, 100, 100, 2800);
    const result = detectWalls(input);
    assert.equal(result.truncated, true, 'the exhausted hatch analysis must be reported');
    assert.deepEqual(shapes(result.walls), [
      { a: [350, 100], b: [350, 2900], thickness: 1 },
    ], 'the separate vertical sweep still recovers the full wall');
  });

  it('rejects invalid dimensions, buffers and physical parameters before analysis', () => {
    const input = raster();
    const invalid: Partial<DetectionInput>[] = [
      { width: 0 }, { height: 1.5 }, { width: 3073 }, { height: Infinity },
      { rgba: new Uint8ClampedArray(4) }, { metresPerPixel: 0 }, { metresPerPixel: NaN },
      { minLength: -1 }, { minThickness: 0 }, { maxThickness: 0.01 },
      { maxThickness: Infinity }, { threshold: -1 }, { threshold: 256 }, { threshold: NaN },
    ];
    for (const change of invalid) assert.throws(() => detectWalls({ ...input, ...change }), RangeError);
  });
});
