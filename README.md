<p align="center"><img src="brand/commonplace-book-logo-with-name-white-bg.png" alt="Commonplace Book" width="440"></p>

# Commonplace Book

Read a photographed book page and its marginalia in desktop Chrome. This first milestone exercises the private extraction path through Firebase AI Logic. The transcription lasts until the next scan or page reload. Other browsers, including those on phones and tablets, show a notice to open the website in Chrome on a computer. The phone camera page at `/capture` works in mobile browsers.

## Run the extraction check

1. Use Node 24.12+ and run `npm ci`.
2. Register a Firebase web app and enable Firebase AI Logic with the Gemini Developer API. In Google Cloud Fraud Defense, create a score-based Web key for `commonplacebook.link`. Register that key under the web app’s reCAPTCHA Enterprise provider in Firebase App Check. Verify token requests before enabling enforcement for AI Logic.
3. Copy `.env.example` to `.env.local`. Enter the web app's Firebase configuration and reCAPTCHA site key. For book covers, enable the **Books API** in the same Google Cloud project. Create a separate API key with **Websites** restrictions (`https://commonplacebook.link/*` and `http://localhost:5173/*`) and an API restriction of **Books API** only. Set it as `VITE_GOOGLE_BOOKS_API_KEY`. Without it, covers depend on identifiers from the lookup. For local development, generate a UUID, register it under App Check → Manage debug tokens, and use it as the debug token.
4. Run `npm run dev` and open localhost in desktop Google Chrome. The gear menu contains **Chrome setup** and **Settings**. Follow [Scan a page](#scan-a-page) to try a known page.
5. Compare the handwritten notes and their linked quotations, printed running header and page number against a known page. Check the SDK inference source. Include a multiline note and separate notes beside the header and page number. Inspect DevTools Network during each scan for image or note payloads.
6. Run `npm test` for type checking and `npm run build` for the production bundle. Deploy with `firebase deploy --only hosting --project YOUR_PROJECT_ID`. In Firebase Hosting, add `commonplacebook.link` as a custom domain and apply the DNS records supplied by the setup wizard. Once Hosting shows the domain as connected, repeat the scan at `https://commonplacebook.link` in a clean Chrome profile, testing with the multimodal flag disabled and enabled.

The localhost and hosted inference checks require a configured project and a compatible Chrome installation.

## Scan a page

Choose how to get the page photo. Chrome prepares the local model the first time you scan a file or open phone pairing. If Chrome asks for another click to start the download, select **Read photo** to continue with the selected file.

- **Choose file** opens the file picker. Choose a JPEG or PNG that includes the handwritten margins.
- **Use phone camera** displays a QR code. Connect both devices to the same Wi-Fi, scan the code with the phone’s camera, then take a photo or choose a JPEG or PNG up to 25 MiB. Check the preview and tap **Send to desktop**. Keep the phone page open to send the next page. Either device can disconnect.

If camera access is denied on the phone, allow it in the site's permissions or use **Choose photo** on the phone.

For any of these inputs, a photo wider than it is tall prompts you to choose **Left page**, **Right page**, or **Whole photo**. For a centered spread, read one half at a time. Each new scan replaces the previous transcription. Select **Stop reading** to cancel a local read, or **Select manually** to correct a completed selection.

## Set up phone pairing

1. In the desktop app’s Firebase project, enable **Authentication → Sign-in method → Anonymous**. Create a **Realtime Database** instance in **Locked mode**. Copy its full HTTPS instance URL from the **Data** tab into `VITE_FIREBASE_DATABASE_URL` in `.env.local`.
2. Deploy the pairing rules with `firebase deploy --only database --project YOUR_PROJECT_ID`. The supplied rules grant access under `phoneRooms`. If the database also serves another app, merge its existing rules and check that parent paths restrict room access before deploying.
3. Serve the phone’s `/capture` page over HTTPS using either a local tunnel or a web host. Both browsers use the same Firebase project. On a hosted HTTPS site, the QR uses the desktop site’s origin by default. On localhost, it defaults to `https://commonplacebook.link`. Set `VITE_PHONE_CAPTURE_ORIGIN` to override either default. Vite reads these values when the dev server starts or the production bundle is built.

### Test with a phone through ngrok

1. Connect the phone and desktop to the same Wi-Fi. Run `ngrok http 5173` on the desktop and copy the HTTPS forwarding origin that ngrok displays. Restrict tunnel access to your test devices or testers because the Vite dev server exposes client configuration, including any configured App Check debug token.
2. Set `VITE_PHONE_CAPTURE_ORIGIN` in `.env.local` to that origin, for example `https://your-tunnel.ngrok-free.app`. The app adds `/capture` and the invitation to the QR. Vite also uses the hostname from this setting to allow requests through the tunnel. The phone uses the reCAPTCHA Enterprise site key on this origin, so include the tunnel hostname in the key’s allowed domains if domain verification is enabled.
3. Start or restart Vite with `npm run dev -- --port 5173 --strictPort`. Open `http://localhost:5173` in desktop Chrome and select **Use phone camera**. Opening the tunnel's home page on a phone shows the Chrome notice, so use the QR code. Scan the QR on the phone, take or choose a photo, and tap **Send to desktop**. A wide photo should prompt for a page area on the desktop.
4. If ngrok assigns a new URL, update the origin, restart Vite, and generate a fresh QR. A Vite **Blocked request** message means you should compare the requested hostname with the current setting. Before a production build, remove the tunnel override or replace it with the intended production capture origin.

### Pairing lifetime and checks

An unused QR code expires after five minutes. One phone can claim it and send successive pages while both tabs remain open and connected. Closing or reloading either tab ends the session. Scan a fresh code to reconnect. Firebase exchanges the WebRTC connection details, then the desktop removes the room. Page images travel over the encrypted direct connection. Chrome reads each page on the desktop. You can then choose **Send to Cloud AI** on the desktop. Guest Wi-Fi, office networks, VPNs, or local-network permissions can block direct connections. If pairing times out, allow local network access, connect both devices to a Wi-Fi network that allows devices to communicate, and select **Create fresh code**.

To check pairing locally, install the Firebase CLI, Java, desktop Chrome, Playwright for Python, Pillow, pyzbar and the system zbar library. Run `firebase emulators:exec --only auth,database --project demo-phone "python tests/phone_capture.py"`. The test decodes the displayed QR and uses separate Chrome sessions with real WebRTC and local Firebase emulators. For a hardware check, repeat with iPhone Safari and Android Chrome, including a wide spread, a second page, camera permission denial and disconnection.

## Linked notes and marked passages

Automatic selection lists each marked quotation with its linked handwritten notes. A visible arrow takes priority, followed by a nearby aligned passage. When a scan contains one note and one quotation that is safe to send, Chrome can still link them if it misses either box. It looks for two shared terms, including one capitalized beyond the first word in either transcription. Ambiguous notes appear under **Unlinked notes**.

If Chrome misses a marked passage or confuses it with a note, it can make one more on-device read. For a single visible mark it reads a close crop. For several or uncertain marks it checks the page for marked print. You can correct the result with **Select manually**.

The Cloud AI box previews eligible printed quotations in reading order and the running header. Select **Send to Cloud AI** beneath the preview to request a summary, suggested tags and a possible book identification. After enrichment, a separate Google Search–grounded lookup uses the printed passage and running header to identify the containing book. Any suggested title or author is an optional hint. The edition card shows verified catalogue details and tries available covers from the publisher, Google Books and Open Library. With a Books API key, the app finds the Google Books volume itself. It searches by title and author, prefers the edition with the lookup's ISBN, and searches by ISBN only if the title finds nothing. It sends only those edition details. No sign-in is required. If extraction finds no passage, the cloud request is skipped. If the request fails, the transcription stays visible and you can retry.

### Manual selection

**Select manually** beneath the page image opens manual selection on the same photo without rescanning. The automatic boxes that passed the local checks are pre-drawn, together with any page tabs found at the paper edge. Choose a box type (printed passage, handwritten note, sticky note or page tab), then drag on the photo to draw a box. Drag a box to move it, or drag its corners to resize it. This works with a mouse, touch or a pen. With a keyboard, use **Add box**, then the arrow keys to move the box, Shift with the arrow keys to resize it, and Delete to remove it. Chrome's on-device model reads each new or changed box from a full-resolution crop of the photo. Edit the text if needed.

1. Draw a **Handwritten note** box around the comment and a **Printed passage** box around the quotation, in either order. The editor uses the detected arrows and the positions of your boxes to pair them.
2. Select the note and check **Linked passage**. **Automatic** shows the matching passage’s box number or **Unlinked** when the match is unclear. Moving or resizing a box updates automatic matches.
3. To correct a match, choose the passage by its number and text. Your choice follows that box through moves, resizes and text edits. Removing it or changing its type leaves the note unlinked. Choose **Automatic** to resume matching, or **Unlinked** to keep the note separate.

**Cloud AI** and **Book details** appear below the editor when you open manual selection. **Send to Cloud AI** starts disabled because the automatically drawn boxes start unticked. Tick **Include for Cloud AI** beside a printed passage, or draw a new printed passage box, which starts ticked.

Once the selected passages have been read, check the preview. It shows the selected print in top-to-bottom order and the running header. Choose **Send to Cloud AI** to get passage notes. **Book details** then shows the lookup progress and result. Editing the selection requires a fresh send. Note links stay on the device, and boxes last until the next scan or reload.

With desktop Chrome, Pillow and Playwright for Python installed, run `python tests/manual_selection.py` for the offline browser regression checks of automatic selection, cancelling a read from a file upload, and manual box drawing with a mouse, touch and keyboard. The checks also simulate other browsers and phones to check the notice, and that `/capture` still opens without it. The script builds a temporary bundle with dummy Firebase configuration and intercepts network requests.
