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

- The only animation is the hybrid AI flight in `src/HybridFlight.tsx`. Follow the **Motion** section of `brand/README.md` for any change.
- Animate only `transform` and `opacity` (Web Animations API, measured once with FLIP), and honour `prefers-reduced-motion` with fades only.
- Keep it truthful: printed text moves to Cloud AI only when the person sends it, and the photo and handwriting never go there.

### Logo

- The mark on its own works down to **24 px wide**. At 16 px it is acceptable only as a favicon.
- The logo with the name must be at least **200 px wide**.
- Keep clear space around the logo at least as tall as the note strip, about a quarter of the mark's height.
- Place it on white or very light backgrounds. Don't recolour, stretch, rotate, outline or add drop shadows to it, and don't add sparkles or AI symbols.
- Use the files in `brand/` (or their copies in `public/`). Don't redraw the logo by hand. It is generated from `brand/source`.

## Checks

Run `npm test` (type check) and `npm run build` before opening a pull request.
