<p align="center"><img src="brand/commonplace-book-logo-with-name-white-bg.png" alt="Commonplace Book" width="440"></p>

# Commonplace Book

Read a photographed book page and its marginalia in desktop Chrome. This first milestone exercises the private extraction path through Firebase AI Logic. The transcription lasts until the next scan or page reload.

## Run the extraction check

1. Use Node 24.12+ and run `npm ci`.
2. Register a Firebase web app and enable Firebase AI Logic with the Gemini Developer API. In Google Cloud Fraud Defense, create a score-based Web key for `commonplacebook.link`. Register that key under the web app’s reCAPTCHA Enterprise provider in Firebase App Check. Verify token requests before enabling enforcement for AI Logic.
3. Copy `.env.example` to `.env.local`. Enter the web app's Firebase configuration and reCAPTCHA site key. For book covers, enable the **Books API** in the same Google Cloud project. Create a separate API key with **Websites** restrictions (`https://commonplacebook.link/*` and `http://localhost:5173/*`) and an API restriction of **Books API** only. Set it as `VITE_GOOGLE_BOOKS_API_KEY`. Without it, covers depend on identifiers from the lookup. For local development, generate a UUID, register it under App Check → Manage debug tokens, and use it as the debug token.
4. Run `npm run dev`. Open localhost in desktop Google Chrome and follow **Chrome setup**. Click **Prepare local model**, then select a PNG or JPEG, including the handwritten margins. Automatic selection reads the handwritten notes, separately underlined or highlighted printed quotations, the running header and the page number. If it picks the wrong text, choose **Draw my own boxes**. For a photo wider than it is tall, choose **Left page**, **Right page**, or **Whole photo**. For a centered spread, read one half at a time. Each selection replaces the previous transcription. Use **Stop reading** to cancel a slow local scan.
5. Compare the handwritten notes and their linked quotations, printed running header and page number against a known page. Check the SDK inference source. Include a multiline note and separate notes beside the header and page number. Inspect DevTools Network during each scan for image or note payloads.
6. Run `npm test` for type checking and `npm run build` for the production bundle. Deploy with `firebase deploy --only hosting --project YOUR_PROJECT_ID`. In Firebase Hosting, add `commonplacebook.link` as a custom domain and apply the DNS records supplied by the setup wizard. Once Hosting shows the domain as connected, repeat the scan at `https://commonplacebook.link` in a clean Chrome profile, testing with the multimodal flag disabled and enabled.

The localhost and hosted inference checks require a configured project and a compatible Chrome installation.

## Linked notes and marked passages

Automatic selection lists each marked quotation with its linked handwritten notes. A visible arrow takes priority, followed by a nearby aligned passage. When a scan contains one note and one quotation that is safe to send, Chrome can still link them if it misses either box. It looks for two shared terms, including one capitalized beyond the first word in either transcription. Ambiguous notes appear under **Unlinked notes**.

The app sends eligible printed quotations in reading order and the page header to Cloud AI for a summary, suggested tags and a possible book identification. After enrichment, a separate Google Search–grounded lookup uses the printed passage and running header to identify the containing book. Any suggested title or author is an optional hint. The edition card shows verified catalogue details and tries available covers from the publisher, Google Books and Open Library. With a Books API key, the app finds the Google Books volume itself. It searches by title and author, prefers the edition with the lookup's ISBN, and searches by ISBN only if the title finds nothing. It sends only those edition details. No sign-in is required. If extraction finds no passage, the cloud request is skipped. If the request fails, the transcription stays visible and you can retry.

### Linking boxes by hand

**Draw my own boxes** opens manual selection on the same photo without rescanning. The automatic boxes that passed the local checks are pre-drawn, together with any page tabs found at the paper edge. Choose a box type (printed passage, handwritten note, sticky note or page tab), then drag on the photo to draw a box. Drag a box to move it, or drag its corners to resize it. This works with a mouse, touch or a pen. With a keyboard, use **Add box**, then the arrow keys to move the box, Shift with the arrow keys to resize it, and Delete to remove it. Chrome's on-device model reads each new or changed box from a full-resolution crop of the photo. Edit the text if needed.

1. Draw a **Handwritten note** box around the comment and a **Printed passage** box around the quotation, in either order. The editor uses the detected arrows and the positions of your boxes to pair them.
2. Select the note and check **Linked passage**. **Automatic** shows the matching passage’s box number or **Unlinked** when the match is unclear. Moving or resizing a box updates automatic matches.
3. To correct a match, choose the passage by its number and text. Your choice follows that box through moves, resizes and text edits. Removing it or changing its type leaves the note unlinked. Choose **Automatic** to resume matching, or **Unlinked** to keep the note separate.

Links stay on the device. Use **Include in enrichment** to choose which printed passages to send. Passages you draw start ticked for enrichment. Automatic ones start unticked. **Enrich selected passages** sends only the ticked printed text and the displayed running header, in top-to-bottom order. Any change requires a new confirmation. Boxes last until the next scan or reload.

With desktop Chrome, Pillow and Playwright for Python installed, run `python tests/manual_selection.py` for the offline browser regression checks of automatic selection and manual box drawing with a mouse, touch and keyboard. The script builds a temporary bundle with dummy Firebase configuration and intercepts network requests.
