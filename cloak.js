// Image-processing core with no DOM access, so Node tests can import it.
// Frames are RGBA byte arrays (as from canvas getImageData); HSV uses OpenCV's
// scale: hue 0–179, saturation and value 0–255.

// Cloth colors as [hue center, hue tolerance, minimum saturation].
// Red stays strict (hue 175–179 or 0–3, saturation >= 200) so skin is not keyed;
// green and blue sit far from skin hues, so they can be looser.
export const PRESETS = {
  red: [179, 4, 200],
  green: [60, 25, 100],
  blue: [110, 15, 120],
};

const MIN_VALUE = 25;

/** Split center ± tolerance into ranges inside the 0–179 hue wheel. */
export function hueRanges(center, tolerance) {
  const lo = center - tolerance, hi = center + tolerance;
  if (lo < 0) return [[0, hi], [180 + lo, 179]];
  if (hi > 179) return [[lo, 179], [0, hi - 180]];
  return [[lo, hi]];
}

export function rgbToHsv(r, g, b) {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = (g - b) / d;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 30;
    if (h < 0) h += 180;
  }
  return [Math.round(h) % 180, max ? Math.round((d * 255) / max) : 0, max];
}

/** 1 where the pixel matches the cloth color, else 0. */
export function colorMask(data, w, h, [center, tolerance, minSat]) {
  const ranges = hueRanges(center, tolerance);
  const mask = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    const [hue, sat, value] = rgbToHsv(data[p], data[p + 1], data[p + 2]);
    if (value < MIN_VALUE || sat < minSat) continue;
    for (const [lo, hi] of ranges) {
      if (hue >= lo && hue <= hi) { mask[i] = 1; break; }
    }
  }
  return mask;
}

// Sum of src over a (2r+1)² square around each pixel, clipped at the borders.
function boxSum(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) s += src[row + x];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s;
      if (x + r + 1 < w) s += src[row + x + r + 1];
      if (x - r >= 0) s -= src[row + x - r];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) s += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s;
      if (y + r + 1 < h) s += tmp[(y + r + 1) * w + x];
      if (y - r >= 0) s -= tmp[(y - r) * w + x];
    }
  }
  return out;
}

// Number of in-frame pixels in the square around (x, y).
function area(x, y, w, h, r) {
  return (Math.min(x + r, w - 1) - Math.max(x - r, 0) + 1) *
         (Math.min(y + r, h - 1) - Math.max(y - r, 0) + 1);
}

function erode(mask, w, h, r) {
  const s = boxSum(mask, w, h, r), out = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) out[i] = s[i] === area(x, y, w, h, r) ? 1 : 0;
  }
  return out;
}

function dilate(mask, w, h, r) {
  const s = boxSum(mask, w, h, r), out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = s[i] > 0 ? 1 : 0;
  return out;
}

/** Detect the cloth, clean the mask (open then close), and feather its edges: 0–1 per pixel. */
export function clothAlpha(data, w, h, color = PRESETS.red) {
  let mask = colorMask(data, w, h, color);
  mask = dilate(erode(mask, w, h, 3), w, h, 3); // opening drops speckles
  mask = erode(dilate(mask, w, h, 3), w, h, 3); // closing fills small gaps
  const s = boxSum(mask, w, h, 2), alpha = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) alpha[i] = s[i] / area(x, y, w, h, 2);
  }
  return alpha;
}

/** Bilinear resize of a 0–1 alpha map from w×h to W×H. */
export function resizeAlpha(alpha, w, h, W, H) {
  const out = new Float32Array(W * H), sx = w / W, sy = h / H;
  for (let Y = 0, i = 0; Y < H; Y++) {
    const fy = Math.min(Math.max((Y + 0.5) * sy - 0.5, 0), h - 1);
    const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, h - 1), ty = fy - y0;
    for (let X = 0; X < W; X++, i++) {
      const fx = Math.min(Math.max((X + 0.5) * sx - 0.5, 0), w - 1);
      const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, w - 1), tx = fx - x0;
      const top = alpha[y0 * w + x0] * (1 - tx) + alpha[y0 * w + x1] * tx;
      const bottom = alpha[y1 * w + x0] * (1 - tx) + alpha[y1 * w + x1] * tx;
      out[i] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

/** Blend background into frame where alpha is high; writes into out (RGBA). */
export function composite(frame, background, alpha, out) {
  for (let i = 0, p = 0; i < alpha.length; i++, p += 4) {
    const a = alpha[i];
    out[p] = frame[p] * (1 - a) + background[p] * a;
    out[p + 1] = frame[p + 1] * (1 - a) + background[p + 1] * a;
    out[p + 2] = frame[p + 2] * (1 - a) + background[p + 2] * a;
    out[p + 3] = 255;
  }
  return out;
}

/** Color key from the patch around (x, y), or null if the spot is too dull to key. */
export function pickColor(data, w, h, x, y, radius = 4) {
  x = Math.min(Math.max(Math.round(x), 0), w - 1);
  y = Math.min(Math.max(Math.round(y), 0), h - 1);
  const sats = [];
  let sin = 0, cos = 0;
  for (let yy = Math.max(0, y - radius); yy <= Math.min(h - 1, y + radius); yy++) {
    for (let xx = Math.max(0, x - radius); xx <= Math.min(w - 1, x + radius); xx++) {
      const p = (yy * w + xx) * 4;
      const [hue, sat] = rgbToHsv(data[p], data[p + 1], data[p + 2]);
      sats.push(sat);
      // Circular mean, so a patch straddling hue 179/0 averages to red, not cyan.
      sin += Math.sin((hue * Math.PI) / 90);
      cos += Math.cos((hue * Math.PI) / 90);
    }
  }
  sats.sort((a, b) => a - b);
  const sat = sats[sats.length >> 1];
  if (sat < 80) return null;
  const hue = ((Math.round((Math.atan2(sin, cos) * 90) / Math.PI) % 180) + 180) % 180;
  return [hue, 8, Math.min(Math.max(sat - 60, 60), 200)];
}

/** Pixel-wise median of several RGBA frames, to average out camera noise. */
export function medianFrame(frames) {
  const n = frames.length, out = new Uint8ClampedArray(frames[0].length), vals = new Array(n);
  for (let p = 0; p < out.length; p++) {
    if ((p & 3) === 3) { out[p] = 255; continue; }
    for (let k = 0; k < n; k++) {
      const v = frames[k][p];
      let j = k;
      while (j > 0 && vals[j - 1] > v) { vals[j] = vals[j - 1]; j--; }
      vals[j] = v;
    }
    out[p] = vals[n >> 1];
  }
  return out;
}
