import test from "node:test";
import assert from "node:assert/strict";
import {
  rgbToYcc, clothAlpha, coverToImage, resizeAlpha, composite, pickColor, medianFrame,
} from "./cloak.js";

function frame(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) data.set([...paint(x, y), 255], (y * w + x) * 4);
  }
  return data;
}

// Left half "room", right half "cloth".
const split = (room, cloth) => frame(80, 40, (x) => (x < 40 ? room : cloth));
const at = (alpha, x, y, w = 80) => alpha[y * w + x];

test("rgbToYcc separates brightness from color", () => {
  assert.deepEqual(rgbToYcc(255, 255, 255).map(Math.round), [255, 0, 0]);
  const [, cb, cr] = rgbToYcc(90, 90, 90);
  assert.ok(Math.abs(cb) < 1e-9 && Math.abs(cr) < 1e-9);
});

test("any cloth color works, including white, black, gray and pastel", () => {
  const cases = {
    white: [[128, 128, 128], [240, 240, 240]],
    black: [[128, 128, 128], [15, 15, 15]],
    gray: [[240, 240, 240], [128, 128, 128]],
    pastelPink: [[180, 210, 255], [255, 200, 210]],
    red: [[224, 172, 140], [200, 20, 20]],  // room is skin-toned
    green: [[200, 20, 20], [30, 160, 60]],
  };
  for (const [name, [room, cloth]] of Object.entries(cases)) {
    const data = split(room, cloth);
    const color = pickColor(data, 80, 40, 60, 20);
    assert.deepEqual(color, cloth, name);
    const alpha = clothAlpha(data, 80, 40, color);
    assert.equal(at(alpha, 70, 20), 1, `${name} cloth hidden`);
    assert.equal(at(alpha, 10, 20), 0, `${name} room kept`);
  }
});

test("shaded cloth still matches; tolerance controls the reach", () => {
  const data = split([200, 20, 20], [150, 15, 15]);  // same red, 25% darker
  assert.equal(at(clothAlpha(data, 80, 40, [200, 20, 20]), 70, 20), 1);
  assert.equal(at(clothAlpha(data, 80, 40, [200, 20, 20], 10), 70, 20), 0);
});

test("cleanup removes a speckle and feathers the edge", () => {
  const red = [200, 20, 20];
  const data = frame(80, 80, (x, y) =>
    (x >= 20 && x < 60 && y >= 20 && y < 60) || (x === 5 && y === 5) ? red : [20, 25, 35]);
  const alpha = clothAlpha(data, 80, 80, red);
  assert.equal(alpha[5 * 80 + 5], 0);
  assert.equal(alpha[40 * 80 + 40], 1);
  assert.ok(alpha.some((a) => a > 0 && a < 1));
});

test("pickColor takes the median, so one odd pixel does not skew it", () => {
  const data = frame(20, 20, (x, y) => (x === 10 && y === 10 ? [255, 255, 255] : [30, 160, 60]));
  assert.deepEqual(pickColor(data, 20, 20, 10, 10), [30, 160, 60]);
  assert.deepEqual(pickColor(data, 20, 20, -50, 999), [30, 160, 60]);  // clamps to the frame
});

test("coverToImage maps taps on a cropped full-screen view", () => {
  // 16:9 camera on a 4:3 landscape iPad: sides cropped.
  assert.deepEqual(coverToImage(512, 384, 1024, 768, 1280, 720), [640, 360]);
  assert.deepEqual(coverToImage(0, 0, 1024, 768, 1280, 720).map(Math.round), [160, 0]);
  assert.deepEqual(coverToImage(1024, 768, 1024, 768, 1280, 720).map(Math.round), [1120, 720]);
  // Portrait iPad: much more cropped.
  assert.deepEqual(coverToImage(0, 0, 768, 1024, 1280, 720).map(Math.round), [370, 0]);
});

test("resizeAlpha upsamples smoothly and keeps the 0–1 range", () => {
  const big = resizeAlpha(new Float32Array([0, 1, 0, 1]), 2, 2, 8, 6);
  assert.equal(big.length, 48);
  assert.equal(big[0], 0);
  assert.equal(big[7], 1);
  assert.ok(big.some((a) => a > 0 && a < 1));
  assert.ok(big.every((a) => a >= 0 && a <= 1));
  assert.ok(resizeAlpha(new Float32Array(12).fill(1), 4, 3, 10, 7).every((a) => a === 1));
});

test("composite blends and median removes a passing outlier", () => {
  const out = composite([0, 0, 0, 255], [200, 200, 200, 255], [0.25], new Uint8ClampedArray(4));
  assert.deepEqual([...out], [50, 50, 50, 255]);
  const f = (v) => new Uint8ClampedArray([v, v, v, 255]);
  assert.deepEqual([...medianFrame([f(40), f(255), f(40)])], [40, 40, 40, 255]);
});
