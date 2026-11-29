<p align="center"><img src="brand/commonplace-book-logo-with-name-white-bg.png" alt="Commonplace Book" width="440"></p>

# Commonplace Book

For those who love annotating books, **there is no easy way to save the annotations digitally without compromising privacy**.  Book annotations often contain sensitive or personal information which the reader wouldn't want to be read by a cloud AI.

But now with Commonplace Book, we can save handwritten annotations digitally using **Firebase AI Logic Hybrid Inference**; On-device model analyses the handwritten notes and cloud model analyses the printed passages. Save the handwritten annotations, printed passages, sticky notes, page tabs by book title and retrieve them easily with Commonplace Book.

![Commonplace Book reads a photo of a book page and shows what stays on the device and what can be sent to Cloud AI.](demo-gif/page-read.gif)

## Try it in desktop Chrome

1. Open the hosted application link under **Additional Info** in the Devpost submission using desktop Google Chrome. On first use, follow **Chrome setup** in the gear menu to enable the multimodal Prompt API and prepare Chrome for the model download.
2. Choose a JPEG or PNG of a page with an underlined sentence and a handwritten note beside it. You can also pair a phone camera by QR code. The phone sends the photo directly to the desktop over WebRTC. [Photo and pairing instructions](#scan-a-page)
3. Compare the quotation and linked note with the page. If Chrome misses an underline or misreads your handwriting, choose **Select manually**, draw a box around the words and correct the transcription. [Manual selection](#manual-selection)
4. Read the printed passage and running header in the **Cloud AI** preview. Choose **Send to Cloud AI** for a summary, suggested tags and a book lookup. You can also go straight to **Save page**, enter the title and author, and save. In **Search saved books**, try the author's surname plus a word from your annotation. [Cloud preview screenshot](docs/screenshots/hybrid-flight/2-ready-to-send.png) · [Saved books](#save-a-page-and-reopen-a-book)

## How Commonplace Book uses Firebase AI Logic

![Commonplace Book architecture. Desktop Chrome reads the page photo on device through Firebase AI Logic. Send to Cloud AI shares selected print and the running header with Gemini for enrichment and book identification. Save page separately stores transcribed notes and passages in the reader’s Firebase library.](docs/architecture.png)

Commonplace Book finds the handwritten notes and marked passages from an annotated book using on-device model for privacy, it sends the printed passages to the cloud model on approval from the user for finding the book details. Commonplace Book uses **WebRTC** to securely upload photos of book pages to the desktop web application.

Chrome reads the photo through Firebase AI Logic with `ONLY_ON_DEVICE`. If Chrome mistakes a handwritten note for a printed quotation, it tries once more to read the marked print on device. If that read also fails to identify the printed words, the app leaves the quotation out of the Cloud AI preview. User then needs to manually select the handwritten notes and printed passages by drawing boxes over the book page image which is transcribed by the on-device model.  **Send to Cloud AI** uses the previewed print and header for text enrichment with `PREFER_IN_CLOUD`.  

A subsequent **Google Search grounded call** uses those clues(without handwritten notes) and any suggested title or author to identify the book. The app shows the edition details when Gemini(cloud) returns a book title and cites at least one web source. It then uses "Google Books API" to get the cover of the book. [Runtime model calls](src/ai/hybrid.ts) · [Firebase App Check initialization](src/firebase.ts)

Book data along with annotations and the linked marked passages are stored in the **Firebase Realtime Database**(owner-only) using anonymous accounts. Unsaved scans last until the next scan or reload. [Library access rules](database.rules.json)

## Run the extraction check

1. Use Node 24.12+ and run `npm ci`.
2. Register a Firebase web app and enable Firebase AI Logic with the Gemini Developer API. In Google Cloud Fraud Defense, create a score-based Web key for your deployment hostname. Register that key under the web app’s reCAPTCHA Enterprise provider in Firebase App Check. Verify token requests before enabling enforcement for AI Logic.
3. Copy `.env.example` to `.env.local`. Enter the web app's Firebase configuration and reCAPTCHA site key. For local development, generate a UUID, register it under App Check → Manage debug tokens, and use it as the debug token. [Environment variables](#environment-variables)
   For book covers, enable the **Books API** in the same Google Cloud project. Create two browser keys and restrict both to **Books API** only. Under **Websites**, allow only `http://localhost:5173/*` for the development key and only your deployed HTTPS origin followed by `/*` for the production key. Set `VITE_GOOGLE_BOOKS_API_KEY` in `.env.local` to the development key and in `.env.production.local` to the production key. Without a Books API key, covers depend on identifiers from the lookup.
4. Run `npm run dev` and open localhost in desktop Google Chrome. The gear menu contains **Chrome setup** and **Settings**. Follow [Scan a page](#scan-a-page) to try a known page.
5. Compare the handwritten notes and their linked quotations, printed running header and page number against a known page. Check the SDK inference source. Include a multiline note and separate notes beside the header and page number. Inspect DevTools Network during each scan for image or note payloads.
6. Follow [Deploy to Firebase Hosting](#deploy-to-firebase-hosting). Repeat the scan at your deployed URL in a clean Chrome profile, testing with the multimodal flag disabled and enabled.

The localhost and hosted inference checks require a configured project and a compatible Chrome installation.

### Environment variables

| Variable | When to set it | Purpose |
| --- | --- | --- |
| `VITE_FIREBASE_PROJECT_ID` | Required | Identifies the Firebase project. Copy `projectId` from the Firebase web app configuration. |
| `VITE_FIREBASE_API_KEY` | Required | Provides the Firebase web API key used by the SDK. Copy `apiKey` from the web app configuration. |
| `VITE_FIREBASE_APP_ID` | Required | Identifies the registered Firebase web app. Copy `appId` from the web app configuration. |
| `VITE_MESSAGING_SENDER_ID` | Unused by this app. Leave blank. | Firebase's `messagingSenderId` identifies the Firebase Cloud Messaging sender. |
| `VITE_AUTH_DOMAIN` | Unused by this app. Leave blank. | Firebase's `authDomain` is the domain for hosted sign-in flows such as pop-ups and redirects. |
| `VITE_STORAGE_BUCKET` | Unused by this app. Leave blank. | Firebase's `storageBucket` specifies the default bucket for Cloud Storage for Firebase. |
| `VITE_RECAPTCHA_SITE_KEY` | Required | Supplies the reCAPTCHA Enterprise site key registered with Firebase App Check. |
| `VITE_APP_CHECK_DEBUG_TOKEN` | Required for Vite development on `localhost` or `127.0.0.1`. Leave blank in production. | Authenticates local App Check requests using a token registered in the Firebase console. |
| `VITE_GOOGLE_BOOKS_API_KEY` | Optional | Lets the app search Google Books for covers. Use a browser key restricted to the Books API and the site's URLs. |
| `VITE_FIREBASE_DATABASE_URL` | Required for phone pairing and saved books | Selects the Realtime Database instance that carries pairing signals and stores the library. Use the full HTTPS instance URL. |
| `VITE_PHONE_CAPTURE_ORIGIN` | Optional | Sets the HTTPS origin for the phone's `/capture` QR link and adds its hostname to Vite's allowed hosts. To test phone capture against your local Vite server, use an HTTPS tunnel such as ngrok and set this to its HTTPS forwarding origin. Without an override, the QR uses the current hosted HTTPS origin or the built-in hosted origin when run locally. [ngrok setup](#test-with-a-phone-through-ngrok) |

## Deploy to Firebase Hosting

Choose **Firebase Hosting** (static website hosting). The checked-in configuration publishes Vite’s `dist/` directory and routes direct visits to `/capture` through the app. You can skip `firebase init`. [Hosting configuration](firebase.json) · [Firebase Hosting quickstart](https://firebase.google.com/docs/hosting/quickstart)

1. Install Node 24.12+ and the Firebase CLI (`npm install -g firebase-tools`). Run `firebase login` and `firebase projects:list` to find your project ID. In that project, register a web app, enable Firebase AI Logic with the Gemini Developer API, and register your reCAPTCHA Enterprise web site key with App Check. Allow the hostname you’ll serve in the site key’s domain settings.
2. Enable anonymous sign-in, create the Realtime Database, and deploy the supplied rules before the first Hosting release. If the database is shared, merge its existing rules first. [Set up phone pairing and saved books](#set-up-phone-pairing-and-saved-books)
3. From the repository root, copy [.env.example](.env.example) to `.env.production.local` if the production file does not exist. Fill in the Firebase project ID, web API key and app ID from the web app’s SDK configuration, the reCAPTCHA site key, and the exact database URL. Leave `VITE_APP_CHECK_DEBUG_TOKEN=` and `VITE_PHONE_CAPTURE_ORIGIN=` blank for production. The latter makes phone invitations use the current HTTPS origin. For Google Books covers, set `VITE_GOOGLE_BOOKS_API_KEY` to a Books API browser key restricted to your production website.
4. From the repository root, run the following commands, replacing `YOUR_PROJECT_ID` with the project ID used in the production env file. Vite embeds client configuration during the build. Keep private credentials out of these variables and rebuild and redeploy whenever their values change.

   ```sh
   npm ci && npm test && npm run build &&
     firebase deploy --only hosting --project YOUR_PROJECT_ID
   ```

5. Open the URL printed by the CLI in desktop Chrome. For a custom hostname, choose **Hosting → Add custom domain**, enter the hostname, and apply the exact DNS records shown by Firebase. Include the hostname in the reCAPTCHA domain settings and, if used, the production Books key’s website restrictions. Once Hosting shows **Connected**, open the custom URL, scan and save a page, and pair a phone to verify the QR opens `/capture` over HTTPS. [Firebase custom-domain setup](https://firebase.google.com/docs/hosting/custom-domain)

## Scan a page

Choose how to get the page photo. Chrome prepares the local model the first time you scan a file or open phone pairing. If Chrome asks for another click to start the download, select **Read photo** to continue with the selected file.

- **Choose file** opens the file picker. Choose a JPEG or PNG that includes the handwritten margins.
- **Use phone camera** displays a QR code. Connect both devices to the same Wi-Fi, scan the code with the phone’s camera, then take a photo or choose a JPEG or PNG up to 25 MiB. Check the preview and tap **Send to desktop**. Keep the phone page open to send the next page. Either device can disconnect.

If camera access is denied on the phone, allow it in the site's permissions or use **Choose photo** on the phone.

To try the scanner, use **Choose file** to upload one of the three images of varying complexity in [sample-book-pages](sample-book-pages/). Automatic selection works with [post-it-focus.png](sample-book-pages/post-it-focus.png). The other two images may require manual selection.

For any of these inputs, a photo wider than it is tall prompts you to choose **Left page**, **Right page**, or **Whole photo**. For a centered spread, read one half at a time. Each new scan replaces the previous transcription. Select **Stop reading** to cancel a local read. After a stopped or failed read, **Retry reading** scans the same photo and page area again. Select **Select manually** to correct a completed selection.

## Save a page and reopen a book

After a scan, **Save page** appears beneath **Book details**. Use the identified edition, choose a saved book, or enter a title and optional author. Check the page number and click **Save page**. Wait for **Saved** before closing the tab. Pages with the same full title and author appear under one book, even when lookups return different ISBNs. If the author is missing from a scan, you can choose the book from the saved list. Saving an existing page number asks you to review the stored page before replacing it. If older entries contain multiple copies of that page, choose the copy to replace.

Saving sends the running header, page number, transcribed passages, annotations and their links to your Firebase library. Photos and crops stay on your device. In manual selection all readable boxes are included, even when their Cloud AI checkboxes are unticked. **Send to Cloud AI** sends only the selected printed text and running header to Gemini.

After quitting and reopening Chrome, return to the same site in the same profile. Firebase restores your anonymous account automatically. Under **Saved books**, select a title or its cover to see saved pages in page-number order, with their passages and annotations. Clearing site data or closing an Incognito session loses access to its anonymous library. Another device, profile or site origin has its own library.

### Search and delete saved pages

Use **Search saved books** to find a title, author, publisher, year or ISBN, or words from a saved page number, running header, passage or annotation. Book-detail matches open to all pages. Page-text matches list the matching page numbers and open to those pages. You can combine an author’s surname with a word from a handwritten note. All words must match the same book and, for page text, the same page. ISBNs accept spaces and hyphens. Clear the search to return to the full shelf. The browser searches your saved Firebase data without calling AI.

Open a book and choose **Delete page** to remove one saved copy. The book stays on the shelf even after its last page is deleted. **Delete book** removes the grouped book and all its pages, including pages hidden by search. Both actions ask for confirmation. If another tab edits a page while you’re confirming its deletion, review the updated text and confirm again.

If Firebase denies a save, keep the scan tab open. Check that the deployed rules for the configured database include the owner-only library permissions below. Once the rules are in place, click **Save page** again. If the book list still shows an error, click **Retry library**. If a save or deletion waits 15 seconds for confirmation, the app checks the saved state directly. Keep the tab open and choose **Check again** if the first check is inconclusive. This button only reads the library. In **Settings → Download log**, successful operations record `acknowledged` for a Firebase reply or `verified` for an independent server check.

## Set up phone pairing and saved books

1. In the desktop app’s Firebase project, enable **Authentication → Sign-in method → Anonymous**. Create a **Realtime Database** instance in **Locked mode**. Copy its full HTTPS instance URL from the **Data** tab into `VITE_FIREBASE_DATABASE_URL` in `.env.local`.
2. Deploy the database rules before the web bundle with `firebase deploy --only database --project YOUR_PROJECT_ID`. The supplied rules protect pairing under `phoneRooms` and restrict books and pages under `libraries` to their owner. If the database also serves another app, merge its existing rules and check that parent paths restrict access to rooms and libraries before deploying.
3. For projects using Identity Platform, turn off automatic anonymous-account cleanup so readers retain access to their libraries. Accounts already scheduled for deletion remain scheduled. [Firebase anonymous account cleanup](https://firebase.google.com/docs/auth/web/anonymous-auth#automatic-clean-up)
4. Serve the phone’s `/capture` page over HTTPS using either a local tunnel or a web host. Both browsers use the same Firebase project. On a hosted HTTPS site, the QR uses the desktop site’s origin by default. On localhost, the QR uses the built-in hosted origin. Set `VITE_PHONE_CAPTURE_ORIGIN` to use your own HTTPS deployment or tunnel. Vite reads these values when the dev server starts or the production bundle is built.

### Test with a phone through ngrok

1. Connect the phone and desktop to the same Wi-Fi. Run `ngrok http 5173` on the desktop and copy the HTTPS forwarding origin that ngrok displays. Restrict tunnel access to your test devices or testers because the Vite dev server exposes client configuration, including any configured App Check debug token.
2. Set `VITE_PHONE_CAPTURE_ORIGIN` in `.env.local` to that origin, for example `https://your-tunnel.ngrok-free.app`. The app adds `/capture` and the invitation to the QR. Vite also uses the hostname from this setting to allow requests through the tunnel. The phone uses the reCAPTCHA Enterprise site key on this origin, so include the tunnel hostname in the key’s allowed domains if domain verification is enabled.
3. Start or restart Vite with `npm run dev -- --port 5173 --strictPort`. Open `http://localhost:5173` in desktop Chrome and select **Use phone camera**. Opening the tunnel's home page on a phone shows the Chrome notice, so use the QR code. Scan the QR on the phone, take or choose a photo, and tap **Send to desktop**. A wide photo should prompt for a page area on the desktop.
4. If ngrok assigns a new URL, update the origin, restart Vite, and generate a fresh QR. A Vite **Blocked request** message means you should compare the requested hostname with the current setting. Before a production build, remove the tunnel override or replace it with the intended production capture origin.

### Pairing lifetime and checks

An unused QR code expires after five minutes. One phone can claim it and send successive pages while both tabs remain open and connected. Closing or reloading either tab ends the session. Scan a fresh code to reconnect. Firebase exchanges the WebRTC connection details, then the desktop removes the room. Page images travel over the encrypted direct connection. Chrome reads each page on the desktop. You can then choose **Send to Cloud AI** on the desktop. Guest Wi-Fi, office networks, VPNs, or local-network permissions can block direct connections. If pairing times out, allow local network access, connect both devices to a Wi-Fi network that allows devices to communicate, and select **Create fresh code**.

To check pairing locally, install the Firebase CLI, Java, desktop Chrome, Playwright for Python, Pillow, pyzbar and the system zbar library. Run `firebase emulators:exec --only auth,database --project demo-phone "python tests/phone_capture.py"`. The test also covers owner-only library rules, page replacement, search across grouped editions and annotations, and deletion from filtered results. It also checks that saved books reopen after quitting Chrome. It decodes the displayed QR and uses separate Chrome sessions with real WebRTC and local Firebase emulators. For a hardware check, repeat with iPhone Safari and Android Chrome, including a wide spread, a second page, camera permission denial and disconnection.

## Linked notes and marked passages

Automatic selection lists each marked quotation with its linked handwritten notes. A visible arrow takes priority, followed by a nearby aligned passage. When a scan contains one note and one quotation that is safe to send, Chrome can still link them if it misses either box. It looks for two shared terms, including one capitalized beyond the first word in either transcription. Ambiguous notes appear under **Unlinked notes**.

If Chrome misses a marked passage or confuses it with a note, it can make one more on-device read. For a single visible mark it reads a close crop. For several or uncertain marks it checks the page for marked print. You can correct the result with **Select manually**.

The Cloud AI box previews eligible printed quotations in reading order and the running header. Select **Send to Cloud AI** beneath the preview to request a summary, suggested tags and a possible book identification. After enrichment, a separate Google Search–grounded lookup uses the printed passage and running header to identify the containing book. Any suggested title or author is an optional hint. The edition card shows verified catalogue details and tries available covers from the publisher, Google Books and Open Library. With a Books API key, the app finds the Google Books volume itself. It searches by title and author, prefers the edition with the lookup's ISBN, and searches by ISBN only if the title finds nothing. It sends only those edition details. No sign-in is required. If extraction finds no passage, the cloud request is skipped. If the request fails, the transcription stays visible and you can retry.

### Manual selection

**Select manually** beneath the page image opens manual selection on the same photo without rescanning. The automatic boxes that passed the local checks are pre-drawn, together with any page tabs found at the paper edge. Choose a box type (printed passage, handwritten note, sticky note or page tab), then drag on the photo to draw a box. Drag a box to move it, or drag its corners to resize it. This works with a mouse, touch or a pen. With a keyboard, use **Add box**, then the arrow keys to move the box, Shift with the arrow keys to resize it, and Delete to remove it. Chrome's on-device model reads each new or changed box from a full-resolution crop of the photo. Edit the text if needed.

1. Draw a **Printed passage** box around the quotation and select or draw a **Handwritten note**, **Sticky note** or **Page tab** box, in either order. The editor uses the detected arrows and the positions of your boxes to pair them.
2. Select the note or tab and check **Linked passage**. **Automatic** shows the matching passage’s box number or **Unlinked** when the match is unclear. Moving or resizing a box updates automatic matches.
3. To correct a match, choose the passage by its number and text. Your choice follows that box through moves, resizes and text edits. Removing it or changing its type clears the link. Choose **Automatic** to resume matching, or **Unlinked** to keep the annotation separate.

**Cloud AI** and **Book details** appear below the editor when you open manual selection. **Send to Cloud AI** starts disabled because the automatically drawn boxes start unticked. Tick **Include for Cloud AI** beside a printed passage, or draw a new printed passage box, which starts ticked.

Once the selected passages have been read, check the preview. It shows the selected print in top-to-bottom order and the running header. Choose **Send to Cloud AI** to get passage notes. **Book details** then shows the lookup progress and result. Editing the selection requires a fresh send.

Choose **Save page** to keep the text and its passage links, even if you skip Cloud AI. In **Saved books**, each linked sticky note or page tab appears beneath its quotation. A blank marker appears there as **Unlabeled** only when its linked quotation is also saved. The editable boxes last until the next scan or reload.

With desktop Chrome, Pillow and Playwright for Python installed, run `python tests/manual_selection.py` for the offline browser regression checks of automatic selection, cancelling a read from a file upload, and manual box drawing with a mouse, touch and keyboard. The checks also simulate other browsers and phones to check the notice, and that `/capture` still opens without it. The script builds a temporary bundle with dummy Firebase configuration and intercepts network requests.

## License

Copyright 2026 ABISHEK MUTHIAN. Released under the [Apache License 2.0](LICENSE).
