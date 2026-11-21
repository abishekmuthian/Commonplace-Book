<p align="center"><img src="brand/commonplace-book-logo-with-name-white-bg.png" alt="Commonplace Book" width="440"></p>

# Commonplace Book

Read a photographed book page and its marginalia in desktop Chrome. This first milestone exercises the private extraction path through Firebase AI Logic. The transcription lasts until the next scan or page reload.

## Run the extraction check

1. Use Node 24.12+ and run `npm ci`.
2. Register a Firebase web app and enable Firebase AI Logic with the Gemini Developer API. In Google Cloud Fraud Defense, create a score-based Web key for `commonplacebook.link`. Register that key under the web app’s reCAPTCHA Enterprise provider in Firebase App Check. Verify token requests before enabling enforcement for AI Logic.
3. Copy `.env.example` to `.env.local`. Enter the web app's Firebase configuration and reCAPTCHA site key. For local development, generate a UUID, register it under App Check → Manage debug tokens, and use it as the debug token.
4. Run `npm run dev`. Open localhost in desktop Google Chrome and follow **Chrome setup**. Click **Prepare local model**, then select a closely cropped PNG or JPEG.
5. Compare all four fields and the SDK inference source against a known page. Repeat with messy handwriting and margin notes. Inspect DevTools Network during each scan for image or note payloads.
6. Run `npm test` for type checking and `npm run build` for the production bundle. Deploy with `firebase deploy --only hosting --project YOUR_PROJECT_ID`. In Firebase Hosting, add `commonplacebook.link` as a custom domain and apply the DNS records supplied by the setup wizard. Once Hosting shows the domain as connected, repeat the scan at `https://commonplacebook.link` in a clean Chrome profile, testing with the multimodal flag disabled and enabled.

The localhost and hosted inference checks require a configured project and a compatible Chrome installation.

## Google sign-in

Enable Google under Firebase Console → Authentication → Sign-in method and select a project support email. Under Authentication → Settings → Authorized domains, add the hostname used for local development (for example, `localhost`) and `commonplacebook.link`.

Set `VITE_AUTH_DOMAIN` in `.env.local` to the web app configuration's `authDomain`. It defaults to `PROJECT_ID.firebaseapp.com`. Restart Vite after editing the environment, or rebuild before deploying.

Local extraction runs signed out. After scanning a page, choose **Use Cloud AI**, review the printed passage and header, and sign in with Google. **Send printed text** requests a summary and tags. Closing the panel before sending leaves the entry local. Reopen the panel to sign out.
