import test from "node:test";
import assert from "node:assert/strict";
import {
  PRESETS, hueRanges, rgbToHsv, clothAlpha, resizeAlpha, composite, pickColor, medianFrame,
} from "./cloak.js";

// OpenCV-scale HSV (hue 0–179) → RGB, for building test frames.
function hsvToRgb(h, s, v) {
  const hh = (h * 2) / 60, c = (v * s) / 255, x = c * (1 - Math.abs((hh % 2) - 1)), m = v - c;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hh) % 6];
  return [r + m, g + m, b + m].map(Math.round);
}

function frame(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y), p = (y * w + x) * 4;
      data.set([r, g, b, 255], p);
    }
  }
  return data;
}

const solid = (hsv, w = 40, h = 40) => frame(w, h, () => hsvToRgb(...hsv));

test("hue ranges wrap at both ends", () => {
  assert.deepEqual(hueRanges(179, 4), [[175, 179], [0, 3]]);
  assert.deepEqual(hueRanges(2, 5), [[0, 7], [177, 179]]);
  assert.deepEqual(hueRanges(60, 25), [[35, 85]]);
});

test("rgbToHsv matches OpenCV scale", () => {
  assert.deepEqual(rgbToHsv(255, 0, 0), [0, 255, 255]);
  assert.deepEqual(rgbToHsv(0, 255, 0), [60, 255, 255]);
  assert.deepEqual(rgbToHsv(0, 0, 255), [120, 255, 255]);
  assert.deepEqual(rgbToHsv(100, 100, 100), [0, 0, 100]);
});

test("red preset keeps felt red, rejects peach, pink and very dark", () => {
  const cases = [
    [[5, 130, 240], false], [[10, 180, 220], false], [[0, 185, 180], false],
    [[177, 120, 240], false], [[168, 220, 220], false], [[0, 255, 20], false],
    [[0, 240, 210], true], [[177, 236, 148], true], [[178, 216, 45], true],
  ];
  for (const [hsv, expected] of cases) {
    const alpha = clothAlpha(solid(hsv), 40, 40);
    assert.equal(alpha[20 * 40 + 20] === 1, expected, `hsv ${hsv}`);
  }
});

test("cleanup removes a speckle and feathers the edge", () => {
  const red = hsvToRgb(0, 240, 210);
  const data = frame(80, 80, (x, y) =>
    (x >= 20 && x < 60 && y >= 20 && y < 60) || (x === 5 && y === 5) ? red : [20, 25, 35]);
  const alpha = clothAlpha(data, 80, 80);
  assert.equal(alpha[5 * 80 + 5], 0);
  assert.equal(alpha[40 * 80 + 40], 1);
  assert.ok(alpha.some((a) => a > 0 && a < 1));
});

test("green and blue presets ignore red and skin hues", () => {
  assert.equal(Math.min(...clothAlpha(solid([60, 200, 160]), 40, 40, PRESETS.green)), 1);
  assert.equal(Math.min(...clothAlpha(solid([110, 200, 160]), 40, 40, PRESETS.blue)), 1);
  for (const hue of [0, 10, 179]) {
    assert.equal(Math.max(...clothAlpha(solid([hue, 200, 160]), 40, 40, PRESETS.green)), 0);
    assert.equal(Math.max(...clothAlpha(solid([hue, 200, 160]), 40, 40, PRESETS.blue)), 0);
  }
});

test("picking a color keys that cloth and nothing else", () => {
  const data = frame(120, 80, (x) => hsvToRgb(...(x < 60 ? [100, 40, 120] : [140, 210, 170])));
  const color = pickColor(data, 120, 80, 90, 40);
  assert.equal(color[0], 140);
  const alpha = clothAlpha(data, 120, 80, color);
  assert.equal(alpha[40 * 120 + 100], 1);
  assert.equal(alpha[40 * 120 + 20], 0);
});

test("picking handles the red wrap, rejects gray, clamps to the frame", () => {
  const data = frame(80, 80, (x) => hsvToRgb(x < 40 ? 179 : 1, 230, 160));
  const hue = pickColor(data, 80, 80, 40, 40)[0];
  assert.ok(hue >= 178 || hue <= 1, `hue ${hue}`);
  assert.equal(pickColor(solid([0, 20, 200]), 40, 40, 5, 5), null);
  assert.notEqual(pickColor(data, 80, 80, -50, 999), null);
});

test("resizeAlpha upsamples smoothly and keeps the 0–1 range", () => {
  const big = resizeAlpha(new Float32Array([0, 1, 0, 1]), 2, 2, 8, 6);
  assert.equal(big.length, 48);
  assert.equal(big[0], 0);          // left edge stays transparent
  assert.equal(big[7], 1);          // right edge stays keyed
  assert.ok(big.some((a) => a > 0 && a < 1));  // smooth in between
  assert.ok(big.every((a) => a >= 0 && a <= 1));
  assert.ok(resizeAlpha(new Float32Array(12).fill(1), 4, 3, 10, 7).every((a) => a === 1));
});

test("composite blends and median removes a passing outlier", () => {
  const out = composite([0, 0, 0, 255], [200, 200, 200, 255], [0.25], new Uint8ClampedArray(4));
  assert.deepEqual([...out], [50, 50, 50, 255]);
  const f = (v) => new Uint8ClampedArray([v, v, v, 255]);
  assert.deepEqual([...medianFrame([f(40), f(255), f(40)])], [40, 40, 40, 255]);
});
