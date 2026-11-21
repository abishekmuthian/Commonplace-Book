# Commonplace Book brand

![Commonplace Book logo](commonplace-book-logo-with-name-white-bg.png)

## Concept

A handwritten note lifts out of a printed book. That is what Commonplace Book does: it finds the handwriting in a physical book and pulls it out into a digital commonplace book.

- **Open book:** the physical source. The printed text is drawn as thin grey lines.
- **Dashed outline on the right page:** the spot where the note used to be, which shows the note was separated from the page.
- **Highlighter-yellow note strip:** the handwritten passage, tilted 12° and floating above the page. It is the only colour in the mark.
- **Three lift lines:** the motion of the note leaving the page.
- **Hand-drawn style:** wobbly strokes with round caps, as if sketched in a notebook margin.

## Files

| File | What it is | Size |
| --- | --- | --- |
| `commonplace-book-logo.svg` / `.png` / `-white-bg.png` | The mark on its own (primary logo) | 420 × 380 viewBox, PNG 1024 × 926 |
| `commonplace-book-logo-with-name.svg` / `.png` / `-white-bg.png` | The mark with the wordmark | 1060 × 440 viewBox, PNG 2120 × 880 |
| `commonplace-book-icon-square.svg` | The mark centred on a square canvas | 1:1 |
| `icons/icon-16.png`, `icon-32.png`, `icon-48.png` | Favicons | 16, 32, 48 px |
| `icons/icon-180.png` | Apple touch icon, white background | 180 px |
| `icons/icon-192.png`, `icon-512.png` | Web app manifest icons | 192, 512 px |

PNGs are transparent unless the name says `white-bg`. The web app uses copies in `public/` as its favicons.

## Colour palette: highlighter mono

| Role | Name | Hex | Used for |
| --- | --- | --- | --- |
| Ink | Notebook black | `#111111` | Outlines, handwriting, wordmark |
| Accent | Highlighter yellow | `#FFF04D` | Note strip, wordmark underline |
| Paper | Page white | `#FFFFFF` | Page fills |
| Print | Pencil grey | `#9A9A9A` | Printed text lines |

The dashed outline is ink at 60% opacity. Never use the yellow as a text colour, because it has too little contrast on white.

## Typography

The wordmark is set in **Indie Flower (Regular 400)**, a free Google Font under the SIL Open Font License. In the logo files it is converted to outlines, so the font doesn't need to be installed. "Commonplace" and "Book" sit on two lines, left-aligned, with a highlighter-yellow underline under "Book". Use a plain sans-serif for body text.

## Clear space and minimum size

- Keep empty space around the logo at least as tall as the note strip (about a quarter of the mark's height).
- Use the mark down to 24 px wide; at 16 px the handwriting becomes texture, which is fine for favicons.
- Use the logo with the name at 200 px wide or larger, because Indie Flower's thin strokes fade below that.

## Do's and don'ts

- Put the logo on white or very light backgrounds.
- Don't recolour the note or the outlines, and don't add sparkles or AI symbols.
- Don't stretch, rotate, outline or add drop shadows to the logo.
- Don't replace the scribble with real words. It is deliberately unreadable so it works at any size.

## Regenerating

The logo is generated in code with [Rough.js](https://roughjs.com/) using fixed seeds, so every build is identical.

```sh
cd brand/source
npm install
npx playwright install chromium   # if you don't already have it
npm run build                     # rewrites the files in brand/ and the favicons in public/
```

`gen.cjs` also writes the earlier concepts and the colour palettes to `out/`, and `fonts.cjs` writes the font comparison to `font-options/`.
