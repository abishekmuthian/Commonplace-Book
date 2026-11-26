# Commonplace Book — implementation plan

Entry for the Firebase **#BuildHybridAI 2026** hackathon, Web (Chrome) category.
Deadline: **30 Nov 2026, 2:00 PM PT** (1 Dec, 3:30 AM IST). Plan written 16 Nov 2026.

## 1. What we are building

A web app for desktop Chrome that turns photos of book pages with handwritten notes into searchable commonplace entries. Each entry holds:

- the reader's handwritten note,
- the printed passage the note refers to (the underlined text),
- the source (running header, page number, and book once identified).

**Core idea (the hybrid story):** two models cooperate on one entry.

1. **On-device** (Chrome's built-in model via Firebase AI Logic): reads the photo and extracts the fields. For phone capture, the photo arrives over a direct encrypted connection and the desktop reads the handwriting locally.
2. **Cloud** (Gemini via Firebase AI Logic): receives only the printed passage text and header, which is published material, and returns book/author guess, themes, tags and a one-line summary. Offline, this step falls back to on-device.
3. A per-entry **"keep fully private"** switch skips the cloud entirely.
4. A **transparency panel** on each entry shows what stayed local, what text was sent, and which model handled each step.

## 2. Hackathon requirements

Source: official Overview, Rules and Resources pages at https://firebasehybridaihackathon.devpost.com/ (read 16 Nov 2026).

- All AI inference goes through **Firebase AI Logic**. The repo must show the SDK imported and called at runtime.
- **App Check** is required; debug tokens are accepted in submissions.
- Other Firebase products are encouraged: Firestore, Authentication, Remote Config.
- Platform: Web (Chrome). The rules name Gemini Nano 4, but Firebase confirmed on the hackathon Discord (13 Nov) that whatever on-device model Chrome serves is fine "as long as the model is being accessed via the Firebase AI Logic SDK".
- **Submission:**
  - public GitHub or GitLab repo with an open-source licence visible in the About section (Apache 2.0 preferred), plus setup instructions;
  - text description: how Firebase AI Logic is used, features, value proposition;
  - public YouTube demo video, 3 minutes or less, in English, showing the app running;
  - hosted URL for judges (strongly encouraged);
  - no production keys, secrets or personal data in the repo;
  - commits after the deadline are not evaluated.
- **Judging** (equal weight, scored 1–5 each):
  - Technological Implementation: how well built, how effectively hybrid inference is used;
  - Design: a complete, coherent product, not a proof of concept;
  - Potential Impact: a credible case for a real problem and audience;
  - Quality of the Idea: creative, non-obvious use of Firebase AI Logic.
- Judges may score from the video and description alone.
- **Prizes:** $10,000 / $7,000 / $4,000 overall; $3,000 for Best Web/Chrome.
- The organisers' own example is a notes app that summarises on-device and hands long documents to the cloud. A plain notes app will not score as non-obvious; the note-stays-local, passage-goes-to-cloud split is our differentiator.

## 3. What has been verified

Tested 16 Nov 2026 in Google Chrome on Fedora, calling Chrome's Prompt API directly from the DevTools console (not yet through the Firebase SDK). Chrome was using the Intel integrated GPU.

| Test | Result |
|---|---|
| `LanguageModel.availability()` | `downloadable`, then model downloaded successfully |
| Free transcription of a page photo | Handwritten note correct; 9.3 s; some printed proper nouns wrong; cut-off text was guessed |
| Structured extraction with JSON schema | All four fields correct; 4.8 s |

Observations:

- Chrome downscales every image to **768×768**. Cropping to the page before sending matters.
- Asking for specific fields is more accurate than asking for a full transcription.
- Chrome requires an output language to be specified (`en`).
- Chromium is not expected to work; use Google Chrome.
- The file picker must be opened directly from a user gesture.

Working console test (reference for prompt and schema):

```javascript
const s = await LanguageModel.create({
  expectedInputs: [{ type: "image" }, { type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
});
const schema = {
  type: "object",
  properties: {
    handwritten_note: { type: "string" },
    underlined_passage: { type: "string" },
    page_header: { type: "string" },
    page_number: { type: "string" },
  },
  required: ["handwritten_note", "underlined_passage"],
};
const [h] = await showOpenFilePicker();
const f = await h.getFile();
console.log(await s.prompt([{
  role: "user",
  content: [
    { type: "text", value: "This is a photo of a book page with a handwritten note. Extract: the handwritten note exactly as written; only the printed text that is underlined; the printed running header; the page number. Do not include printed text that is not underlined." },
    { type: "image", value: f },
  ],
}], { responseConstraint: schema }));
```

On 20 Nov 2026, the user confirmed a successful transcription in the localhost app using Firebase AI Logic in `ONLY_ON_DEVICE` mode.

On 26 Nov 2026, the owner-only library rules were deployed to the configured Realtime Database and the project owner disabled automatic anonymous-account cleanup. The scan log recorded a successful `page_save`, and the reader confirmed that **Saved books** showed the book after quitting and reopening Chrome. Later that day, the whole-book deletion rules were released to the production database and the active rules were verified against `database.rules.json`.

**Not yet verified:**

- a DevTools Network inspection during a scan to verify image and note privacy;
- on-device inference on a hosted (non-localhost) origin; an origin-trial token may be needed;
- whether end users on current Chrome still need the `prompt-api-for-gemini-nano-multimodal-input` flag;
- messy handwriting, side-margin notes, pages with no underlining.

## 4. Platform constraints

From https://firebase.google.com/docs/ai-logic/hybrid/web/get-started

- Firebase JS SDK **v12.5.0+**, Chrome desktop **139+**. No on-device support in mobile browsers.
- On-device supports single-turn text generation from text, or text plus JPEG/PNG image, and structured output (JSON, enums). No chat, no tools, no PDFs/audio/video. Images must be inline data.
- On-device limit: **9,216 tokens** per request.
- Inference modes: `PREFER_ON_DEVICE`, `ONLY_ON_DEVICE`, `PREFER_IN_CLOUD`, `ONLY_IN_CLOUD`.
- While the model is downloading, `PREFER_*` modes **silently use the cloud**. `ONLY_ON_DEVICE` waits.
- `initializeDeviceModel()` must be called on or after a user interaction and before the first prompt.
- The response reports whether on-device or cloud inference was used.
- Default cloud model is `gemini-3.5-flash-lite`; it can be overridden.
- Chrome hardware requirements: 22 GB free disk; GPU with more than 4 GB VRAM, or 16 GB RAM and 4+ cores.

## 5. Design

### Flow
1. **Capture**
   - Implemented: import one JPEG or PNG with **Choose file**. **Use phone camera** pairs a phone by QR to send successive photos directly to the same scan flow. Wide images prompt for the left page, right page or whole photo.
   - Planned import enhancements: drag-and-drop and batch import.
2. **Crop:** crop UI; the app resizes to 768 px on the long side itself, so the user sees what the model sees.
3. **Extract (on-device):** `ONLY_ON_DEVICE`, image + prompt + schema → `handwritten_note`, `underlined_passage`, `page_header`, `page_number`. User can correct fields before saving.
4. **Enrich (cloud):** `PREFER_IN_CLOUD`, text only (passage + header) → book/author guess, themes, tags, one-line summary. Skipped or forced to `ONLY_ON_DEVICE` when "keep fully private" is on.
5. In **Select manually**, the reader can link a handwritten note, sticky note or page tab to a printed quotation. **Save page** stores book details, page transcriptions and passage links in the reader’s anonymous Firebase library. A blank sticky note or tab can bookmark a saved quotation.

### Screens
- Implemented: browsers other than desktop Chrome get a notice to open the website in Chrome on a computer. `/capture` stays available to phones.
- Onboarding: model availability check, flag instructions, download progress.
- Page capture with a file picker, phone pairing and page-area selection. The phone’s `/capture` page supports a live camera preview and file selection.
- Entry review: extracted fields, edit, privacy switch, transparency panel.
- **Saved books** lists titles and available covers. Opening a book shows its pages in number order with their passages and annotations. Search matches book details and saved page text, including annotations. Readers can delete an individual page or a whole book. Tag grouping is planned.
- Entry detail.

### Privacy rules (must hold everywhere)
- Desktop Chrome processes photos and handwriting with `ONLY_ON_DEVICE`. Paired phones deliver photos directly over WebRTC.
- If the on-device model is unavailable, stop and explain. Never auto-send the image to the cloud.
- Passage enrichment sends the eligible printed passage and header as text. Firebase pairing exchanges connection details.
- Photos and crops stay on the device. **Save page** explicitly stores transcribed notes and passages in the reader’s UID-protected Realtime Database library.

## 6. Stack and structure

- Vite + React + TypeScript.
- Firebase AI Logic and App Check support extraction and enrichment. The library and phone pairing share Anonymous Auth and Realtime Database. Firebase Hosting is one option for serving the HTTPS capture page.
- The browser searches the reader’s Realtime Database library. Opening a book loads its pages. An active search loads pages across the shelf.
- App Check: reCAPTCHA provider on the hosted domain; debug provider on localhost, with the token in an untracked `.env.local`.

```
src/
  firebase.ts          app, App Check, auth initialisation
  ai/hybrid.ts         the only module that calls firebase/ai
  ai/prompts.ts        prompts and schemas
  library.ts           Realtime Database reads, saves, search matching and deletion
  features/onboarding/
  features/capture/    import and crop
  features/entry/      review, detail, transparency panel
  SavePage.tsx         save form and page replacement confirmation
  SavedBooks.tsx       searchable bookshelf, page contents and deletion confirmations
```

`src/ai/hybrid.ts` exposes:

- `initDeviceModel(onProgress)`
- `extractEntry(image): { fields, source }`
- `enrichPassage(text, { privateOnly }): { enrichment, source, sentText }`

`source` is the SDK-reported inference source (on-device or cloud).

## 7. Schedule

| Days | Work |
|---|---|
| 1 | Firebase project, AI Logic setup, App Check. Repeat the structured extraction through the Firebase SDK on localhost, then on a Firebase Hosting deploy. Test messy and margin-note pages. **Stop and rethink if the SDK path or the hosted origin fails.** |
| 2–5 | Import, crop, extraction, enrichment, transparency panel, page storage in Realtime Database. |
| 6–8 | Library, search, onboarding, error states. |
| 9–11 | Design polish, offline behaviour, hosted deploy hardening. |
| 12–13 | README, Apache 2.0 licence, Devpost description, demo video. |
| 14 | Buffer and submit. |

## 8. Verification

- The phone pairing test exercises camera capture with a simulated device. For a physical phone test, follow the [ngrok walkthrough](README.md#test-with-a-phone-through-ngrok). Check that the phone releases the camera after capture and cancellation, the handwriting is legible in the resulting scan, Firebase receives the pairing details, the photo travels over WebRTC, and the enrichment request carries only the printed passage and header.
- Offline: scan and enrichment both complete, with on-device shown as the source.
- "Keep fully private" entry: zero AI network requests.
- Clean Chrome profile on the hosted URL: onboarding leads to a working scan.
- Fresh clone builds and runs from the README steps.

## 9. Submission checklist

- [ ] Public repo, Apache 2.0 `LICENSE`, licence visible in About
- [ ] README: value proposition, setup, how Firebase AI Logic is used
- [ ] No secrets or debug tokens committed
- [ ] Hosted URL works in a clean Chrome profile
- [ ] Video ≤ 3 minutes, public on YouTube, English
- [ ] Devpost description; platform set to Web (Chrome); marked as a new project
- [ ] Screenshot of the Discord ruling on the on-device model kept with submission notes
