# Animated chibi Trixie

[Preview all the poses](./preview.gif) or use the [sprite sheet](./spritesheet.png) to select an animation.

**OBS** — Add a Browser Source, enable **Local file**, and select `public/trixie-chibi/idle.html` from your checkout. Set the source width to **192** and height to **208**. Keep the PNG beside the HTML. The six-frame idle loop has a transparent background and works without the app running.

**Web** — With the app running, embed the same loop using the snippet below. To display the full sequence instead, use `/trixie-chibi/preview.gif` as an image source.

```html
<iframe src="/trixie-chibi/idle.html" width="192" height="208"
        title="Trixie idling" style="border: 0"></iframe>
```

## Sprite layout

The sheet is 1536 × 2288 pixels. Each cell is 192 × 208 pixels. Count columns and rows from zero at the top left. For canvas, crop at `(column * 192, row * 208)`. For CSS, use the negative of those coordinates as the background position.

| Row | Pose or sequence | Frames, left to right |
| --- | --- | --- |
| 0 | Idle | 6 |
| 1 | Running right | 8 |
| 2 | Running left | 8 |
| 3 | Waving | 4 |
| 4 | Jumping | 5 |
| 5 | Failed | 8 |
| 6 | Waiting | 6 |
| 7 | Running | 6 |
| 8 | Review | 6 |
| 9 | Clockwise gaze, 0° to 157.5° | 8 directions in 22.5° steps |
| 10 | Clockwise gaze, 180° to 337.5° | 8 directions in 22.5° steps |

Use only the listed frames in each row. Trailing cells are transparent.

## Face-only Trixie

The white-and-icy-blue [face-only sprite sheet](./close-up/spritesheet.png) uses the same cell sizes and frame map as the full-body sheet. Use `/trixie-chibi/close-up/spritesheet.png` in your project, or embed `/trixie-chibi/close-up/idle.html` for a transparent 192 × 208 idle loop. [Preview all face-only poses](./close-up/preview.gif).
