# Commonplace Book: agent notes

Commonplace Book is a web app for desktop Chrome that reads photos of book pages with handwritten notes and turns them into commonplace entries, using Firebase AI Logic (on-device first, cloud for printed text only). `PLAN.md` has the plan and `README.md` has setup steps.

## Design spec (required for all UI work)

**Every future UI addition must follow the design spec in [`brand/README.md`](brand/README.md).** That file is the source of truth. The summary below is for quick reference only. If the two disagree, `brand/README.md` wins, so update this summary to match it. If a change needs something the spec doesn't cover, ask before inventing a new colour, font or logo treatment, and update `brand/README.md` in the same pull request once it's agreed.

The spec is applied in `src/style.css`. Reuse its CSS tokens rather than hard-coding values.

### Palette: highlighter mono

| Token | Name | Hex | Use |
| --- | --- | --- | --- |
| `--ink` | Notebook black | `#111111` | Text, outlines, buttons |
| `--highlight` | Highlighter yellow | `#FFF04D` | Underlines, highlights, focus rings, accents |
| `--paper` | Page white | `#FFFFFF` | Card and input fills |
| `--pencil` | Pencil grey | `#9A9A9A` | Borders and rules only |

Derived tokens in `src/style.css`: `--ink-soft` (`#4A4A4A`) for secondary text, `--ink-rule` (ink at 60%) for dashed outlines, and `--page` (`#FAFAFA`) for the page background.

- **Never use yellow as a text colour.** It has too little contrast on white. Use it behind or under ink text instead.
- **Use pencil grey only for borders and rules,** never for text. It is too light to read. Use `--ink-soft` for secondary text.
- Keep backgrounds white or very light. Don't add colours outside the palette.

### Typography

- **Indie Flower (Regular 400)** is for headings at **28 px (1.75rem) and larger** only. Its thin strokes fade below that.
- All body text, labels, buttons, inputs and transcribed values use the plain sans-serif stack (`--font-body`).

### Motion

- The only animation is the upload animation in `src/HybridFlight.tsx`. See **Upload animation** below and the **Motion** section of `brand/README.md`.
- Animate only `transform` and `opacity`, and honour `prefers-reduced-motion` with fades only.

### Logo

- The mark on its own works down to **24 px wide**. At 16 px it is acceptable only as a favicon.
- The logo with the name must be at least **200 px wide**.
- Keep clear space around the logo at least as tall as the note strip, about a quarter of the mark's height.
- Place it on white or very light backgrounds. Don't recolour, stretch, rotate, outline or add drop shadows to it, and don't add sparkles or AI symbols.
- Use the files in `brand/` (or their copies in `public/`). Don't redraw the logo by hand. It is generated from `brand/source`.

## Upload animation

When a page photo is uploaded, `src/HybridFlight.tsx` shows the hybrid split as it really happens. It must stay truthful: never show data going somewhere it doesn't.

### Sequence

1. **Upload.** The 768 px copy of the photo (exactly what the model reads) slides into **On this device**. A highlighter band sweeps the photo and loops until the on-device result arrives.
2. **Result.** A dashed outline appears where the handwriting was, like the logo. The real handwriting, cut from the photo, lifts out with a small tilt and settles in the device tray.
3. **Passage.** A highlighter swipe marks the underlined passage. **Cloud AI** shows "Printed passage ready".
4. **Send.** Only when the person presses **Send printed text** (`CloudEnrichment` calls `onCloud("sending")`) does the passage fly into Cloud AI, as a text slip with the header. On success it reads "sent as text". On failure it goes back to "ready".

### Where the crop comes from

- The on-device call (`extractEntry` in `src/ai/hybrid.ts`) asks for `handwritten_note_box` and `underlined_passage_box` as `[ymin, xmin, ymax, xmax]` on a 0–1000 scale, in the same JSON schema as the four text fields. There's no second model call.
- `parseRegion` in `src/ai/prompts.ts` drops boxes that are malformed, inverted, tiny or cover most of the page.
- `preparePhoto` decodes the file once. `cropRegion` cuts the note from the full-resolution bitmap, at most 720 px wide, and the bitmap is closed afterwards. The previous preview URL and crop are released on the next upload.
- **Text fallback.** Without a usable note box, the note appears as its transcribed text, labelled "stays here". Without a passage box, the passage slip starts from the whole photo. Never fake a crop.
- The model's box accuracy hasn't been verified on real Chrome yet. Check it with real pages before changing the prompt.

### Design rules

- Highlighter mono tokens only. Yellow goes behind or under ink (scan band, passage swipe, crop underline), never as text.
- Labels and slips use `--font-body`. No Indie Flower inside the stage.
- The device and cloud icons are wobbly hand-drawn strokes in `--ink`. No sparkles or AI symbols.
- The device panel has a solid ink border and the cloud panel a dashed one, so local reads as solid and cloud as remote.

### Performance

- Animate only `transform` and `opacity`, with the Web Animations API. Never animate width, height, top, left or anything else that triggers layout.
- Use FLIP: render each item in its final tray position, read its rectangle and the source rectangle on the photo once, then animate from the source to `none`. Don't use a cloned flying layer, and don't measure per frame.
- Set `will-change` (the `.flying` class) only while an item moves.
- The photo panel uses `contain: layout paint`. The scan loop is cancelled as soon as the result arrives.
- On resize, every running animation calls `finish()` so nothing moves from stale positions.
- Trays reserve their height on wide screens, so landing items don't shift the photo.
- Baseline measured with a stubbed model at 1100 px: 5 layouts over the whole result sequence and no frames over 20 ms. Keep it there.

### Responsiveness and accessibility

- Wide screens: photo on the left, device and cloud stacked on the right. The photo is capped at about 62vh tall.
- Up to 640 px: photo on top (about 48vh), device and cloud side by side below. Under 380 px they stack in one column. Slips clamp to 5 lines, or 3 on phones. The page must never scroll sideways.
- With `prefers-reduced-motion: reduce`, nothing moves or sweeps. Items fade in where they end up.
- The stage is `aria-hidden`. The existing `role="status"` line announces each step in words.

### Testing it without Chrome's model

Chrome's on-device model can't run in headless or cloud browsers. To test the animation, stub `window.LanguageModel` (`availability` returns `"available"`, and `create().prompt()` returns the schema JSON with boxes) in a Playwright init script, and use dummy values in `.env.local`. Check desktop and 390 px widths, reduced motion, and a response with empty boxes. Screenshots from PR #4 are in `docs/screenshots/hybrid-flight/`.

## Checks

Run `npm test` (type check) and `npm run build` before opening a pull request.
