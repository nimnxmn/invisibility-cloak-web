# Invisibility Cloak (web)

A browser version of the "invisibility cloak" webcam trick: hold up a solid-colored
cloth and it is replaced with a saved view of the empty room. Runs entirely in the
browser (works on iPad/iPhone Safari), so the video never leaves the device.

Inspired by [chrisoh-zip/invisibility-cloak](https://github.com/chrisoh-zip/invisibility-cloak)
(Python + OpenCV). This is an independent JavaScript implementation of the same
background-replacement idea, keyed on any cloth color you pick.

## Use

1. Open the page, tap **Start** and allow camera access.
2. Prop the device so the camera stays still. Step out of view with the cloth until the
   countdown finishes.
3. Come back, hold up the cloth and **tap it on screen**. Any color works, including white,
   gray and black; anything else in the room with the same color disappears too.

Bottom bar: picked color · recapture background · mask view (white = hidden) · switch
camera · zoom and tolerance. On iPad, turn Center Stage off: it reframes the shot, so the
saved background stops lining up. Add to Home Screen for a full-screen app.

## How it works

1. **Background:** the pixel-wise median of 20 empty-room frames.
2. **Detection:** each pixel is converted to YCbCr and kept if its distance to the picked
   color is within the tolerance. Brightness counts half as much as color, so shaded parts
   of the cloth still match.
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
