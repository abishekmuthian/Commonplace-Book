# Commonplace Book: agent notes

Commonplace Book is a web app for desktop Chrome that reads photos of book pages with handwritten notes and turns them into commonplace entries, using Firebase AI Logic (on-device first, cloud for printed text only). `PLAN.md` has the plan and `README.md` has setup steps.

## Page flow

`src/entry.tsx` loads the scanner only when `isDesktopChrome` in `src/browser-support.ts` passes. Other browsers get `src/UnsupportedBrowser.tsx`, which asks the reader to open the website in Chrome on a computer. The check reads `navigator.userAgentData`, which exists only on HTTPS or localhost: it needs the Google Chrome brand, `mobile` false and a platform other than Android. `HeadlessChrome` is accepted for the tests. Browsers that identify exactly as Chrome, such as Vivaldi or Android Chrome in **Desktop site** mode, can still pass. Keep `/capture` outside this check, since phones use it. Don't use screen width, because narrow desktop windows are supported. Don't check for `LanguageModel` here: Chrome users who still need the flag must reach **Chrome setup**.

1. **Automatic selection.** The reader can immediately choose a JPEG or PNG or pair a phone camera. Both inputs go through `run` in `src/main.tsx`. Prepare the local model on the first scan or when phone pairing starts. If the file picker consumes the activation Chrome needs for the download, **Read photo** retries with the selected file. The header gear menu contains **Chrome setup** and **Settings**. A wide photo waits for a page-area choice before `extractEntry` runs once on the device. Other photos start extraction when the model is ready. `HybridFlight` and the Transcription section show the result. The Cloud AI box previews eligible printed passages and the running header. Enrichment starts only when the reader selects **Send to Cloud AI**.
2. **Held for review.** If the passage has exactly the same words as a handwritten note, `parseFields` sets `needsReview`. If recovery cannot resolve it, the passage is held because the app can't tell print from handwriting there, and sending the note would leak it.
3. **Manual selection.** **Select manually** beneath the page image replaces the animation and transcription with `ManualSelection` on the same photo. It doesn't rescan. See **Manual selection** below. A new photo returns to automatic selection.

There is no mode picker before upload. The former Quick scan and Mixed annotations modes were removed. Older diagnostics exports may still contain their fields `noteMode`, `annotationCounts` and `locatedCount`.

### Phone capture

**Use phone camera** pairs one phone on the same Wi-Fi using a five-minute QR invitation. The HTTPS `/capture` route loads the phone UI independently of the desktop scanner. Firebase Anonymous Auth and Realtime Database carry the WebRTC offer and answer. JPEG and PNG bytes travel on the direct data channel. Pass a complete, validated photo to `run` once. Preserve the current scan on failed delivery, and pause further transfers during a read or page-area choice.

`src/CameraPreview.tsx` requests video on the phone when the reader selects **Take photo** or **Retake**. It requests no audio and prefers a rear-facing camera. **Use photo** encodes the current frame as a JPEG at its intrinsic dimensions. Release every stream track on capture, cancellation, file selection, interruption, page exit or component unmount, including when permission arrives after cancellation. Keep file selection available after a camera error.

`VITE_FIREBASE_DATABASE_URL` selects the signalling database. `VITE_PHONE_CAPTURE_ORIGIN` selects the HTTPS origin that serves `/capture`. Keep the QR builder in `src/phone-pairing.ts` and the host check in `vite.config.ts` in sync. The Vite config loads the active mode’s environment and adds the exact hostname to `server.allowedHosts` when an override is set. Leave Vite’s host defaults in place when it is unset. The README’s [ngrok walkthrough](README.md#test-with-a-phone-through-ngrok) uses port 5173 for both Vite and the tunnel.

## Design spec (required for all UI work)

**Every future UI addition must follow the design spec in [`brand/README.md`](brand/README.md).** That file is the source of truth. The summary below is for quick reference only. If the two disagree, `brand/README.md` wins, so update this summary to match it. If a change needs something the spec doesn't cover, ask before inventing a new colour, font or logo treatment, and update `brand/README.md` in the same pull request once it's agreed.

The spec is applied in `src/style.css`. Reuse its CSS tokens rather than hard-coding values.

For new or changed controls, follow the [layout and controls rules](brand/README.md#layout-and-controls). Reuse the shared action groups and field styles, and check wrapping, divider clearance and keyboard focus at the widths listed there.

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

- The only animation is the upload animation in `src/HybridFlight.tsx`. See **Upload animation** below and the **Motion** section of `brand/README.md`. Manual selection has no animation: boxes follow the pointer directly.
- Animate only `transform` and `opacity`, and honour `prefers-reduced-motion` with fades only.

### Logo

- The mark on its own works down to **24 px wide**. At 16 px it is acceptable only as a favicon.
- The logo with the name must be at least **200 px wide**.
- Keep clear space around the logo at least as tall as the note strip, about a quarter of the mark's height.
- Place it on white or very light backgrounds. Don't recolour, stretch, rotate, outline or add drop shadows to it, and don't add sparkles or AI symbols.
- Use the files in `brand/` (or their copies in `public/`). Don't redraw the logo by hand. It is generated from `brand/source`.

## Upload animation

When a file or camera photo enters extraction, `src/HybridFlight.tsx` shows the hybrid split as it really happens. It must stay truthful: never show data going somewhere it doesn't.

### Sequence

1. **Upload.** The 768 px copy of the photo (exactly what the model reads) slides into **On this device**. A highlighter band sweeps the photo and loops until the on-device result arrives.
2. **Result.** A dashed outline appears where the handwriting was, like the logo. The real handwriting, cut from the photo, lifts out with a small tilt and settles in the device tray.
3. **Passage.** A highlighter swipe marks the underlined passage. **Cloud AI** previews the full eligible text and any running header above **Send to Cloud AI**.
4. **Send.** When the reader selects **Send to Cloud AI**, the passage flies into Cloud AI, as a text slip with the header. On success it reads "sent as text". On failure the preview offers **Retry Cloud AI**.

### Where the crop comes from

- The on-device call (`extractEntry` in `src/ai/hybrid.ts`) asks for the first handwritten note, underlined or highlighted printed passage, running header and page number as separate strings. The optional `additional_handwritten_notes` array holds `text` and `box` for each further handwritten comment in reading order. Keep the first note and passage ahead of that array. Putting the array first caused Chrome to classify printed paragraphs as notes on a single-note page. The prompt says that a pen line of any colour just below printed words underlines them, even between printed lines or reached by a margin bracket or arrow, and that a bracket or arrow alone marks nothing. It also says that underlined, highlighted or pointed-at typeset text is never handwriting. Each note box and the page’s `underlined_passage_box` use `[ymin, xmin, ymax, xmax]` on a 0–1000 scale. `additional_passages` carries each further marked quotation and box. Chrome is asked for an empty array when there are no others. The parser also accepts older responses that omit it. `arrows` holds visible tail and head points in [y, x] order. Apply handwriting checks separately to each quotation before assembling the eligible printed text. If the local pixel check finds multiple bright marker bands, the prompt includes their approximate positions as reading hints. Only the on-device transcription supplies passage text. When a quotation is empty, repeats a note, has overlapping boxes, or disagrees with visible marks, automatic selection makes at most one additional on-device call. An isolated line is read from the full-resolution photo along the underline or inside the highlighter band. For several or uncertain marks, the page is read again for marked print only. Unresolved candidates stay local. Manual selection (below) makes one on-device call per box the reader draws or changes.
- `parseRegion` in `src/ai/prompts.ts` drops boxes that are malformed, inverted, tiny or cover most of the page.
- If a note box and any passage box overlap by more than half of the smaller one (`overlapRatio` in `src/ai/prompts.ts`), `extractEntry` drops both, keeping the other notes independent. They are different parts of the page, so heavy overlap means at least one is misplaced.
- After parsing, `extractEntry` checks each remaining box against the same downscaled photo the model read. `hasTextEvidence` in `src/ai/region-evidence.ts` looks for rows with stroke-like contrast near both the top and bottom of the box. This rejects blank crops and boxes with large blank vertical margins. A box around unrelated text can still pass.
- `preparePhoto` decodes the file once. `cropRegion` cuts the note from the full-resolution bitmap, at most 720 px wide, and the bitmap is closed afterwards. The previous preview URL and all crops are released on the next upload.
- **Text fallback.** Without a usable note box, the note appears as its transcribed text, labelled "read on device". Without a usable passage box, skip the highlight and start the passage slip from the whole photo when the user sends it. Never fake a crop.
- On real Chrome the boxes are rough and vary between runs of the same page. A box can land partly on the note and partly on printed text and still pass `hasTextEvidence`. The diagnostics log records `noteBoxes` in note order and `passageBox` (`accepted`, `missing`, `overlap` or `no_evidence`) for each scan. The arrays `passageBoxes` and `passageTexts` cover all quotation slots in model order; the legacy singular fields describe the first slot. It also records `passageText`: `present`, `empty` when the model returned no marked passage, or `repeats_handwriting` when `parseFields` held a passage that matched the end of a note. Check those on real pages before changing the prompt.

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
- Only decorative visuals in the stage are `aria-hidden`. Expose the preview and controls to assistive technology. The existing `role="status"` line announces each step in words.

### Testing it without Chrome's model

Chrome's on-device model can't run in headless or cloud browsers. To test the animation, stub `window.LanguageModel` (`availability` returns `"available"`, and `create().prompt()` returns the schema JSON with boxes) in a Playwright init script, and use dummy values in `.env.local`. Check desktop and 390 px widths, reduced motion, and a response with empty boxes. For crop regressions, use a photo fixture with visible strokes and stub three boxes in separate runs: one tightly around the strokes, one over blank background, and one extending far above the strokes. Check that only the first produces a crop or highlight and that the other two preserve the transcribed text. Also stub a note box mostly inside the passage box, such as note `[255,18,520,330]` and passage `[260,40,700,640]`, and check that neither the crop nor the highlight appears. Screenshots from PR #4 are in `docs/screenshots/hybrid-flight/`.

For a real-model regression check, scan the Periyar page with the handwritten question about Marxism and the arrow to four underlined lines. Expect one handwritten comment including its wrapped ending, the marked printed passage through “women’s liberation”, the printed running header and page 21. The following paragraph beginning “On his return” belongs in neither transcription. Repeat the scan and also check a page with several distinct handwritten comments.

The Epicureanism page is a known automatic-selection failure. It has a green note, “But is Epicureanism really about pleasure?…”. A red bracket leads from it to an arrow and to underlines under list item “1. Seeking pleasure: Think of Hedonism and some ideas from Epicureanism.” Automatic selection usually returns an empty passage, or the same words with overlapping boxes as both note and passage, which is held for review. Prompt changes didn't fix this. Check that drawing a passage box over item 1 and a note box over the green note reads both correctly. Item 2, “Finding pleasure in duty”, should appear in neither.

For the Seneca page with a yellow sticky note, check that the printed preview contains exactly “One of my favorite Stoic philosophers is Seneca.” The handwritten comment about Epicurus stays local. The red underline slopes across the page and stops before “He”.

Stubbed model outputs exercise parsing, crop construction, rendering and routing. Use real Chrome to check transcription accuracy.

## Manual selection

Chrome's on-device model often confuses printed and handwritten text on a whole page. The **Manual selection** section in `src/ManualSelection.tsx` lets the reader fix the automatic selection on the same photo without rescanning.

- `boxesFromAuto` in `src/ai/annotations.ts` pre-draws the accepted automatic note and passage boxes and the edge tabs from `findEdgeTabs` in `src/ai/page-tabs.ts`. Rejected automatic boxes are not pre-drawn.
- Box types are printed passage, handwritten note, sticky note and page tab. `readBox` in `src/ai/hybrid.ts` reads each box on the device from a crop of the full-resolution page (`decodePage`), at most 768 px on its longest side, with a prompt for that box type and a `{ text }` schema. Read again whenever a box is drawn, moved, resized or relabelled. Text edits never trigger a read.
- Both views use `matchPassages` for geometry. Arrow endpoints must each resolve to a single box within 3% of the page’s shorter side. Conflicting or unresolved arrows at a note leave it unlinked. Without an arrow at the note, consider horizontally or vertically aligned passages within 10% of the shorter side. The nearest must beat the next candidate by more than 3% of that side.
- Uploads also check the image for long margin brackets with distinct arrowheads. If either region is unusable on a scan with exactly one note and one passage eligible for enrichment (and no other transcribed passage), `sharesSubject` can link the texts. It requires two distinct shared terms, including one capitalized beyond the opening word in either transcription. It groups related forms such as “Marxism” and “Marxist”. A text link supplies no crop or highlight.
- Handwritten notes, sticky notes and page tabs use the same **Linked passage** control in manual selection. `linkedPassage` is undefined for **Automatic**, a stable passage box ID for a pinned link, and null for **Unlinked**. Recompute automatic links from the current boxes. Preserve a pinned ID through edits and reordering. Deleting or relabelling its target sets it to null. Keep linking independent of the enrichment checkboxes.
- All on-device calls go through the `serial` queue in `src/ai/hybrid.ts`, because the SDK's `promptOptions` and `createOptions` objects are shared between calls.
- Manual selection always shows **Cloud AI** and **Book details**. **Send to Cloud AI** sends only ticked printed passages and the header to Gemini as text. The photo and crops stay local. Only an explicit **Save page** stores transcribed annotations in the Firebase library. Any change clears the confirmation.
- Input uses Pointer Events with pointer capture, so mouse, touch and pen share one path. The photo has `touch-action: none`. Moves are coalesced to one update per animation frame, and the photo rectangle is measured once per drag. Drags smaller than the `parseRegion` minimum are discarded.
- On coarse pointers, handles have a hit area of at least 44 px. Keyboard users can add a box, move it with the arrow keys, resize it with Shift and the arrow keys, and delete it with Delete. Escape cancels a drag.
- Scroll anchoring is turned off while manual selection is open, because the growing list would otherwise scroll the page under the pen.
- Nothing animates. See **Manual selection** in `brand/README.md` for the box styles.
- When changing a shared action or result panel, check every view that offers it. For manual selection, render the cloud controls and book-details heading on entry. Gate the send action on ready, ticked text and mount the lookup only after enrichment succeeds. The [manual cloud control states](brand/README.md#cloud-controls-in-manual-selection) define what the reader sees.
- `tests/manual_selection.py` starts with `verify_browser_support`, which overrides `navigator.userAgentData` to check the notice, the scanner and `/capture` at 1100 px and 390 px. It then covers automatic selection followed by manual selection. It checks cancellation when reading a wide upload and verifies that a subsequent upload succeeds. It tests mouse drawing at 1100 px, touch drawing through CDP at 390 px, reduced motion, keyboard use, the cloud payload, Books API cover choice and placeholders, and the log. It stubs `window.LanguageModel`, the Firebase and Books API requests and the cover images.
- `tests/phone_capture.py` uses Chrome’s fake video device to check phone capture and covers phone camera permission denial.

## Book details

- After passage enrichment succeeds, `lookupBook` in `src/ai/hybrid.ts` sends the printed passage and running header to Cloud AI for a Google Search–grounded lookup. The title and author from enrichment are optional hints. Run lookup even when both are empty. Keep the photo and handwritten note on the device.
- Treat the running header as a possible chapter title. Use the passage subject and publisher or library catalogues to identify the containing book. Display a match only when the parsed edition has a title and the response includes a web grounding source.
- In `src/BookDetails.tsx`, show the cover and available title, author, publisher, year and checksum-valid ISBN-13. Keep search terms and suggestion widgets out of the panel. Use the existing handwritten section heading, body font and highlighter-mono tokens.
- Try the Orient BlackSwan publisher cover for its editions first. Next try the Google Books volume found by `searchGoogleBooks` in `src/ai/book-covers.ts` (`google_books_search`). That search uses the Books API key `VITE_GOOGLE_BOOKS_API_KEY` and runs only for a displayed match. It first searches by main title and author surname. Among the results, it takes the volume carrying the lookup's ISBN, then an exact main-title match, then one differing only in a leading article. Lookalikes such as summaries don't match. A separate ISBN query runs only when the title search finds nothing. Google Books often lacks the ISBNs of Indian and regional editions, so a title match may show another edition's cover. A single query is the common case. After that, try the volume ID Gemini supplied (`google_books`), then Open Library by ISBN. If an image fails, try the next candidate. Google Books serves unknown volumes as a successful 128 × 170 "image not available" picture, so `BookDetails` treats that size as a failure. Send the Books API only the edition's ISBN, title and author. Keep the edition details visible when all covers fail.
- Regression example: the printed header “The Complete Rationalist as Anti-philosopher” and passage about Periyar and Marxist theory identify *Periyar: A Study in Political Atheism* by Karthick Ram Manoharan (Orient BlackSwan, 2022, ISBN 9789354421679). Use this as a test case. Keep lookup logic independent of the example.

## Saved books

**Save page** follows **Book details** in both views and works before enrichment. Save only text and edition metadata. Manual selection uses ready boxes, independent of the Cloud AI checkboxes. Save a blank sticky note or page tab only when its linked passage is also saved. The saved-books index and page contents are separate, owner-only branches under `libraries/{uid}`. Update the book and page atomically and check the page revision in the rules before replacing it. Phone pairing reuses the anonymous desktop identity. Keep library browsing independent of model preparation and book lookup.

Search the metadata of every edition grouped under a title and author. Match the remaining query words within one page, including its label, header and annotations. With an empty query, subscribe only to the open book’s pages. With a nonblank query, reuse page subscriptions across keystrokes and release them when search ends.

Delete one page by its stored book ID and page ID with a revision-checked transaction. If the revision changed, show the newer text and ask for confirmation again. Keep an empty book available for future saves. Whole-book deletion removes each grouped edition and its entire page branch in one owner-authorized update, including pages hidden by search.

## Scan diagnostics

For a failed save, inspect the scan’s `page_save` events. A permission denial can occur while checking for an existing page or writing the update. A skipped save with reason `replacement_required` is waiting for confirmation. On `permission_denied`, compare the rules on the configured instance with `database.rules.json`. An instance with only `phoneRooms` rules rejects library reads and writes. The open scan can retry after the owner-only library rules are deployed. A `page_save` success records `acknowledged` for a database reply or `verified` for a fresh server read matching the submitted page and revision. After 15 seconds without acknowledgement the app checks the server. An inconclusive check offers **Check again**, which only reads. The export’s separate `library` array covers the last 20 shelf deletion attempts, including those made without a scan. Inspect `step`, `elapsedMs` and the last observed `connected` value for a pending operation. Older exports may omit these fields or save events.

For an unlinked note, inspect the successful extraction event. `linkedNoteCount` counts notes paired on upload. `textLink` records whether the single-pair text fallback supplied the link. Read these alongside `noteBoxes` and `passageBoxes`. The optional `recovery` object records the trigger, method (crop or page), and outcome (recovered, unresolved, or failed). The box and text arrays still describe the first read. Older exports may omit the linking and recovery fields.

When investigating a reported scan, check the available export from **Settings → Download log**. It covers the last 20 scans in that browser. Read `cloud` for passage enrichment and `book_lookup` for the subsequent identification attempt. `manual` records opening manual selection and confirming it, with `boxCounts` per type. `box_read` records each on-device box read with its `boxKind` and outcome. `book_cover` follows a matched lookup with the same `attempt`. Its first event lists `coverSources` in the order they will be tried, plus `isbnClue` and `volumeIdClue` (`valid`, `invalid` or `missing`). It also records `coverSearch` (`matched_title_isbn`, `matched_title`, `matched_isbn`, `no_match`, `request_error` or `not_configured`), with `coverSearchStatus` for an HTTP failure. If there are no candidates, it is `skipped` with reason `no_candidates`. Each image then logs `succeeded`, with `coverSource` and the loaded `imageWidth` × `imageHeight`, or `failed`. A Google Books 128 × 170 image is its "image not available" placeholder. It is logged as `failed` with reason `placeholder`, and the next candidate is tried. Browsers don't expose the HTTP status of a failed image. Keep cover URLs, identifiers, search terms and the API key out of the log. Older exports may lack lookup events.

Keep each lookup attempt and retry traceable through its start and outcome. Record which clues were present, the usable source count, the outcome reason and available SDK error code or HTTP status. Preserve the distinction between an explicit no-match, missing sources, an unusable response and a request failure. Keep photos, transcriptions, search queries, prompts and raw responses out of the log.

## Checks

For changes to selection or cloud controls, cover the transition from **Select manually** in the browser test. At 1100 px and 390 px, check **Cloud AI**, **Send to Cloud AI** and **Book details** by accessible role and name before ticking anything. Assert visibility separately from enabled state so a hidden button cannot pass the disabled check. Tick and untick a passage, verify the preview and button state, and check that the cloud and lookup request counts stay unchanged. After an explicit send, verify the payload and the book result. Include the empty state when testing changes to how boxes are created.

Run `npm test` (type check) and `npm run build` before opening a pull request. For UI, browser support, selection, cloud or cover changes, also run `python tests/manual_selection.py`. It needs Playwright for Python, Pillow and desktop Google Chrome. Without a local install, use `uv run --no-project --with playwright --with pillow python tests/manual_selection.py`. It builds a temporary bundle with dummy configuration and makes no real network requests.

For saved-library, phone pairing, transfer and `src/entry.tsx` routing changes, run `firebase emulators:exec --only auth,database --project demo-phone "python tests/phone_capture.py"`. A standalone Firebase CLI can put its own older Node first on the path and break the Vite build. If so, set `PATH` inside the quoted command so the project’s Node comes first. For Vite host changes, request `/capture` using the configured tunnel hostname, a different tunnel hostname and localhost. Expect HTTP 200, 403 and 200 respectively.
