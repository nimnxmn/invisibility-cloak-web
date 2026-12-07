// Image-processing core with no DOM access, so Node tests can import it.
// Frames are RGBA byte arrays (as from canvas getImageData).

export const DEFAULT_TOLERANCE = 40;

// Brightness counts half as much as color (weight 0.5² on the squared term):
// shading and highlights change a cloth's brightness far more than its color.
const LUMA_WEIGHT = 0.25;

/** RGB → YCbCr (BT.601): Y is brightness, Cb/Cr are the color. */
export function rgbToYcc(r, g, b) {
  return [
    0.299 * r + 0.587 * g + 0.114 * b,
    -0.168736 * r - 0.331264 * g + 0.5 * b,
    0.5 * r - 0.418688 * g - 0.081312 * b,
  ];
}

/**
 * 1 where the pixel's color is within `tolerance` of the cloth color, else 0.
 * Works for any cloth color, including white, gray and black; anything in the
 * room that shares the color is keyed too.
 */
export function colorMask(data, w, h, [r, g, b], tolerance = DEFAULT_TOLERANCE) {
  const [y0, cb0, cr0] = rgbToYcc(r, g, b), limit = tolerance * tolerance;
  const mask = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    const R = data[p], G = data[p + 1], B = data[p + 2];
    const dy = 0.299 * R + 0.587 * G + 0.114 * B - y0;
    const dcb = -0.168736 * R - 0.331264 * G + 0.5 * B - cb0;
    const dcr = 0.5 * R - 0.418688 * G - 0.081312 * B - cr0;
    if (dcb * dcb + dcr * dcr + LUMA_WEIGHT * dy * dy <= limit) mask[i] = 1;
  }
  return mask;
}

/**
 * Map a point inside an element showing the image with `object-fit: cover`
 * (centred, scaled to fill, edges cropped) to that image's pixel coordinates.
 */
export function coverToImage(x, y, boxW, boxH, imgW, imgH) {
  const scale = Math.max(boxW / imgW, boxH / imgH);
  return [(x - (boxW - imgW * scale) / 2) / scale, (y - (boxH - imgH * scale) / 2) / scale];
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
export function clothAlpha(data, w, h, color, tolerance = DEFAULT_TOLERANCE) {
  let mask = colorMask(data, w, h, color, tolerance);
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

/** The cloth's color as [r, g, b]: per-channel median of the patch around (x, y). */
export function pickColor(data, w, h, x, y, radius = 4) {
  x = Math.min(Math.max(Math.round(x), 0), w - 1);
  y = Math.min(Math.max(Math.round(y), 0), h - 1);
  const channels = [[], [], []];
  for (let yy = Math.max(0, y - radius); yy <= Math.min(h - 1, y + radius); yy++) {
    for (let xx = Math.max(0, x - radius); xx <= Math.min(w - 1, x + radius); xx++) {
      const p = (yy * w + xx) * 4;
      for (let c = 0; c < 3; c++) channels[c].push(data[p + c]);
    }
  }
  return channels.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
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
