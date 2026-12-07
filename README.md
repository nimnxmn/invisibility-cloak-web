# Invisibility Cloak (web)

A browser version of the "invisibility cloak" webcam trick: hold up a solid-colored
cloth and it is replaced with a saved view of the empty room. Runs entirely in the
browser (works on iPad/iPhone Safari), so the video never leaves the device.

Inspired by [chrisoh-zip/invisibility-cloak](https://github.com/chrisoh-zip/invisibility-cloak)
(Python + OpenCV). This is an independent JavaScript implementation of the same
HSV chroma-key technique, with a cloth color picker added.

## Use

1. Open the page and tap **Start camera**, then allow camera access.
2. Prop the device so the camera stays still. Step out of view with the cloth until **READY**.
3. Come back and hold up the cloth. Pick **Red / Green / Blue**, or **tap the cloth** on
   screen to key whatever color it is.

Matte, strongly saturated fabric works best. Green or blue keys more cleanly than red,
because red is close to skin tones.

## How it works

1. **Background:** the pixel-wise median of 20 empty-room frames.
2. **Detection:** each pixel is converted to HSV (OpenCV scale, hue 0–179) and kept if its
   hue is within the cloth's range and its saturation is high enough.
3. **Cleanup:** morphological opening then closing (7×7) removes speckles and fills gaps;
   a 5×5 box blur feathers the edge.
4. **Compositing:** `frame × (1 − α) + background × α`. Detection runs at 480 px wide for
   speed; the mask is bilinearly upsampled and compositing runs at up to 1280 px, so the
   picture stays sharp.

## Develop

No build step. Serve the folder over HTTP (cameras need `localhost` or HTTPS):

```bash
python -m http.server 8000   # then open http://localhost:8000
node --test                  # unit tests for cloak.js
```
