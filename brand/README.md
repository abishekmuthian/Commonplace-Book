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

## Motion

The app has one animation, in `src/HybridFlight.tsx`. It retells the logo's idea with the reader's own page: the handwritten note lifts out of the photo and is read on this device, and the printed passage travels to Cloud AI as text.

- **Truthful order.** The photo goes to the device first and a highlighter band sweeps it while the model reads. When the result arrives, the real handwriting is cut from the photo, leaves a dashed outline behind (like the logo) and settles in "On this device". The passage is marked with a highlighter swipe. The Cloud AI box previews the eligible printed text and running header. The passage flies when the reader selects **Send to Cloud AI**. If sending fails, the preview offers a retry.
- **Real crops, with a fallback.** The on-device model returns one box per handwritten note and one for each separately marked quotation. Each note with a usable crop lifts into the device tray. A note with a missing or implausible box appears there as transcribed text.
- **Feel.** Lifts tilt a few degrees and follow a short arc, like a note being picked up. Ease `cubic-bezier(.2,.7,.2,1)`, 0.7 to 1 s per move, about 2.5 s in total after the result arrives.
- **Performance.** Animate only `transform` and `opacity` with the Web Animations API. Measure each move once (FLIP): render the item in its final place, then animate it from where it came from. Crop once from the decoded bitmap. Set `will-change` only while moving. A resize mid-move jumps to the end state.
- **Reduced motion.** With `prefers-reduced-motion: reduce`, nothing moves or sweeps. Items fade in where they end up.
- **Colour and type.** Same palette and rules as everything else: yellow only behind or under ink, no new colours, no sparkles or AI symbols. The animation is decorative (`aria-hidden`); the status line says each step in words.

### Manual selection

When the reader draws their own boxes, the photo becomes a drawing surface beside the grouped list of boxes. On phones, the photo sits above the list.

- Handwritten note, sticky note and page tab boxes have a dashed outline in ink at 60%, like the logo.
- Printed passage boxes have a solid ink outline and highlighter yellow behind the print (multiply blend), like a highlighter swipe. The yellow is never text.
- The selected box gets a solid ink outline and square white corner handles with ink borders. Focus uses the standard ink-and-highlighter ring.
- Dragging just outside any corner rotates the box around its center. A curved ink arrow with a white keyline marks the rotation cursor. On touchscreens the selected box shows a curved arrow on a white circular handle with a 44 px touch target. With the box focused, the bracket keys rotate it one degree at a time.
- Each box carries a small number chip in ink on white, using the body font. The same number appears in the list.
- For handwritten notes, sticky notes and page tabs, show the linked passage’s box number or **Unlinked** in the list. Use the standard **Linked passage** select for corrections.
- Nothing animates. Boxes follow the pointer directly.

#### Cloud controls in manual selection

Place **Cloud AI** and **Book details** below the editor as soon as manual selection opens. Keep both sections visible as the selection changes. Use the same **Send to Cloud AI** label as automatic selection.

| Reader’s state | Cloud AI | Book details |
| --- | --- | --- |
| No passages drawn or ticked | Show the disabled send button. Explain how to draw a printed passage or tick **Include for Cloud AI**. | Explain that sending the selected text starts the process of identifying the book. |
| A ticked passage is still being read | Keep the button disabled and show the on-device reading status. | Keep the pre-send explanation visible. |
| Selected print is ready | Preview the selected text and any running header above the enabled button. | Wait for the reader to send. |
| Reader has sent the selection | Disable duplicate sends. Show passage notes or the enrichment error with its retry action. | After enrichment succeeds, show lookup progress, then the edition, no-match message or error. |

Editing the selection clears the previous confirmation and book result. Update the preview and let the reader send the revised text explicitly.

### Saved pages and books

Place **Save page** directly below **Book details** in both scan views. Explain the Firebase save beside the button. Use the existing section headings, form labels and focus styles. **Saved books** sits below the scanner. A title and available cover open the book’s pages in place. Use body type for passages and annotations, with the existing highlighter rule beside each transcription. Saving and browsing use static controls.

Place the labelled **Search saved books** field above the titles. Show matching page numbers beneath a book when its page text matches. Place **Delete page** beside the saved transcription and **Delete book** inside the expanded book. Use an inline confirmation naming the target, with initial focus on **Cancel**. The book confirmation includes pages hidden by search.

## Layout and controls

Apply these rules to every new or updated screen, including confirmations, empty states and retries. Reuse the shared styles in [src/style.css](../src/style.css).

- Group related buttons in the shared `.actions` layout. Its `--control-gap` (`0.75rem`) applies between buttons and between rows when they wrap.
- Leave at least one `--control-gap` between an action button and an adjacent horizontal divider. Measure from the button edge to the divider. For example, the first saved page’s top border must clear **Delete book** and its keyboard focus ring.
- Use `--label-gap` (`0.5rem`) between a stacked field label and its input, textarea or select. Use the shared field styles for body type, paper fill, pencil border, rounded corners and the ink-and-highlighter focus ring.
- Let panel padding provide the space above an opening heading. Subsequent headings can use a top margin to separate them from preceding content.

When reviewing a UI change, open the affected states at 1100, 390 and 360 px. Use long labels or content to exercise wrapping, then tab through the visible controls. Check that focus rings clear nearby rules and controls and that the page fits without horizontal scrolling.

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
