import { Fragment, lazy, Suspense, useRef, useState } from "react";
import { extractEntry, initDeviceModel, preparePhoto, type PageArea } from "./ai/hybrid";
import { ExtractionResponseError } from "./ai/prompts";
import { SavePage } from "./SavePage";
import { SavedBooks } from "./SavedBooks";
import { useLibrary, type Edition } from "./library";
import { BookDetails } from "./BookDetails";
import { ManualSelection } from "./ManualSelection";
import { boxesFromAuto } from "./ai/annotations";
import { findEdgeTabs, type TabCandidate } from "./ai/page-tabs";
import { CloudEnrichment } from "./CloudEnrichment";
import { HybridFlight, type CloudState } from "./HybridFlight";
import { downloadLog, record, startScan } from "./diagnostics";
import { inferenceSourceLabel } from "./inference-source";
const PhoneReceiver = lazy(() => import("./PhoneReceiver").then(module => ({ default: module.PhoneReceiver })));

type CaptureSource = "file" | "phone";
type CapturedPhoto = { file: File; source: CaptureSource };

function chromeSetupMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Chrome could not prepare the local model.";
  return message + " Open Chrome setup in the gear menu for help.";
}

export default function App() {
  const library = useLibrary();
  const [edition, setEdition] = useState<Edition>();
  const [label, setLabel] = useState("");
  const modelPreparation = useRef<Promise<void>>(undefined);
  const [modelProgress, setModelProgress] = useState("");
  const [pendingRead, setPendingRead] = useState<{
    input: CapturedPhoto; area?: PageArea; action: "Read photo" | "Retry reading";
  }>();
  const [pairing, setPairing] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(false);
  const lastPage = useRef<{ file: File; area?: PageArea }>(undefined);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof extractEntry>> & { scan: string; tabs: TabCandidate[] }>();
  const [preview, setPreview] = useState<{ url: string; width: number; height: number }>();
  const [cloud, setCloud] = useState<CloudState>("idle");
  const [sendAttempt, setSendAttempt] = useState(0);
  const previous = useRef<{ url?: string; crops?: ImageBitmap[] }>({});
  const [widePhoto, setWidePhoto] = useState<CapturedPhoto>();
  const [localRead, setLocalRead] = useState<{ source: CaptureSource; controller: AbortController }>();
  function prepareModel() {
    if (!modelPreparation.current) {
      setModelProgress("Preparing the local model…");
      modelPreparation.current = initDeviceModel(progress => {
        setModelProgress("Downloading model · " + Math.round(progress * 100) + "%");
      }).catch(error => {
        modelPreparation.current = undefined;
        throw error;
      }).finally(() => setModelProgress(""));
    }
    return modelPreparation.current;
  }

  function togglePhoneCamera() {
    setPairing(!pairing);
    if (pairing) return;
    if (!widePhoto && !pendingRead) setStatus("");
    // Start any first-time download from the desktop click before the phone delivers a photo.
    void prepareModel().catch(error => {
      setPairing(false);
      setStatus(chromeSetupMessage(error));
    });
  }

  async function run(input: CapturedPhoto, area?: PageArea) {
    const scan = startScan();
    let stage: "photo" | "model" | "extraction" = "photo";
    setBusy(true);
    setPendingRead(undefined);
    setEdition(undefined);
    setResult(undefined);
    setManual(false);
    setCloud("idle");
    setSendAttempt(0);
    try {
      const { file, source } = input;
      if (previous.current.url) URL.revokeObjectURL(previous.current.url);
      previous.current.crops?.forEach(crop => crop.close());
      previous.current = {};
      setPreview(undefined);
      setWidePhoto(undefined);
      const photo = await preparePhoto(file, area);
      record(scan, "photo", "succeeded");
      if (!photo) {
        setWidePhoto(input);
        setStatus("For an open book, read one page at a time. For a single wide page, choose the whole photo.");
        record(scan, "extraction", "skipped", undefined, { reason: "awaiting_page_selection" });
        return;
      }
      previous.current.url = photo.previewUrl;
      try {
        stage = "model";
        await prepareModel();
        stage = "extraction";
        lastPage.current = { file, area };
        record(scan, stage, "started", undefined, { area: area ?? "whole" });
        setPreview({ url: photo.previewUrl, width: photo.canvas.width, height: photo.canvas.height });
        setStatus("Reading your page on this device…");
        const controller = new AbortController();
        setLocalRead({ source, controller });
        let entry;
        try {
          entry = await extractEntry(photo, controller.signal);
        } catch (error) {
          controller.signal.throwIfAborted();
          throw error;
        }
        if (controller.signal.aborted) {
          entry.notes.forEach(note => note.crop?.close());
          controller.signal.throwIfAborted();
        }
        previous.current.crops = entry.notes.flatMap(note => note.crop ? [note.crop] : []);
        record(scan, stage, "succeeded", undefined, {
          noteBoxes: entry.noteBoxes, passageBox: entry.passageBoxes[0], passageText: entry.passageTexts[0],
          passageBoxes: entry.passageBoxes, passageTexts: entry.passageTexts,
          linkedNoteCount: entry.links.size, textLink: entry.textLink, recovery: entry.recovery,
        });
        if (!entry.passage) record(scan, "cloud", "skipped");
        // Edge tabs are found locally from the same downscaled photo, for manual selection to pre-draw.
        setLabel(entry.pageNumber);
        setResult({ ...entry, scan, tabs: findEdgeTabs(photo.canvas) });
      } finally {
        photo.bitmap.close();
      }
      setStatus(source === "phone" ? "Page read on this desktop." : "Page read. Chrome transcribed your photo on this device.");
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError";
      const needsActivation = stage === "model" && input.source === "file" &&
        error instanceof DOMException && error.name === "NotAllowedError";
      record(scan, stage === "model" ? "extraction" : stage, needsActivation ? "skipped" : "failed", error, {
        reason: needsActivation ? "awaiting_model_activation" : stage === "model" ? "local_model_unavailable" :
          cancelled ? "aborted" : error instanceof ExtractionResponseError ? error.reason : "request_error",
      });
      setPreview(undefined);
      if (needsActivation) {
        // Opening the file picker can consume the activation needed for a first-time download.
        setPendingRead({ input, area, action: "Read photo" });
        setStatus("Select Read photo to start the local model download and scan.");
      } else if (stage === "model") setStatus(chromeSetupMessage(error));
      else if (stage === "extraction") {
        setPendingRead({ input, area, action: "Retry reading" });
        if (cancelled) setStatus("Reading stopped. Retry reading this page or choose another photo.");
        else if (error instanceof ExtractionResponseError) setStatus(error.message + " You can also retry this page.");
        else setStatus("Chrome could not finish reading this page. Retry reading or choose a closer crop.");
      } else setStatus(error instanceof Error ? error.message : "Chrome could not complete this step.");
    } finally {
      setLocalRead(undefined);
      setBusy(false);
    }
  }
  const readingFile = localRead?.source === "file";
  const readingPhone = localRead?.source === "phone";
  const stopReading = () => localRead?.controller.abort();
  const unlinked = result?.notes.filter(note => !result.links.has(note.id)) ?? [];
  const passages = result?.passages.filter(p => !p.needsReview) ?? [];
  const held = result?.passages.flatMap((p, i) => p.needsReview ? [i + 1] : []) ?? [];
  return <main>
    <header>
      <a href="/" aria-label="Commonplace Book home"><img src="/logo-with-name.svg" alt="Commonplace Book" width="250" height="104"/></a>
      <button type="button" className="options-trigger" aria-label="Options" popoverTarget="scanner-options">
        <span aria-hidden="true">⚙︎</span>
      </button>
      <div id="scanner-options" className="options-panel" popover="auto">
        <details><summary>Chrome setup</summary>
          <p>Use desktop Google Chrome 139 or later. Enable the multimodal Prompt API at <code>chrome://flags/#prompt-api-for-gemini-nano-multimodal-input</code>, relaunch Chrome, and check the model at <code>chrome://on-device-internals</code>.</p>
        </details>
        <details><summary>Settings</summary>
          <p>Download diagnostic events for the last 20 scans and 20 saved-library deletion attempts in this browser. The log contains timestamps, processing steps, lookup attempts, which clues were present, which cover sources were tried and the loaded image sizes, whether the photo regions were used, source counts, outcomes and available error codes.</p>
          <button type="button" onClick={downloadLog}>Download log</button>
        </details>
      </div>
    </header>
    <h1>Read an <span>annotated</span> page</h1>
    <p>Choose a page photo that includes the annotations, or take one with your phone. Automatic selection links handwritten notes to marked passages using arrows and their positions on the page. If it gets them wrong, you can manually select marked passages and annotations.</p>
    <section aria-label="Page capture">
      <div className="capture-controls">
        <button type="button" disabled={!readingFile && (busy || receiving)} onClick={readingFile ? stopReading : () => fileInput.current?.click()}>
          {readingFile ? "Stop reading" : "Choose file"}
        </button>
        <input ref={fileInput} type="file" hidden accept="image/jpeg,image/png" disabled={busy || receiving} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void run({ file, source: "file" });
        }}/>
        <button disabled={!readingPhone && busy && !pairing} aria-expanded={readingPhone ? undefined : pairing}
          onClick={readingPhone ? stopReading : togglePhoneCamera}>
          {readingPhone ? "Stop reading" : "Use phone camera"}
        </button>
      </div>
      {pairing && <Suspense fallback={<p role="status">Opening phone pairing…</p>}>
        <PhoneReceiver ready={!modelProgress && !busy && !widePhoto} onReceiving={setReceiving}
          onPhoto={file => void run({ file, source: "phone" })} onClose={() => setPairing(false)} />
      </Suspense>}
      {pendingRead && <button className="read-photo" disabled={busy || receiving}
        onClick={() => void run(pendingRead.input, pendingRead.area)}>{pendingRead.action}</button>}
      {widePhoto && <fieldset className="page-area" disabled={busy}>
        <legend>Read from this photo</legend>
        <div className="actions">
          <button onClick={() => void run(widePhoto, "left")}>Left page</button>
          <button onClick={() => void run(widePhoto, "right")}>Right page</button>
          <button onClick={() => void run(widePhoto, "whole")}>Whole photo</button>
        </div>
      </fieldset>}
      <p role="status">{modelProgress || status}</p>
    </section>
    {preview && !manual && <HybridFlight key={preview.url} previewUrl={preview.url} width={preview.width} height={preview.height} cloud={cloud}
      result={result} onSelectManually={() => setManual(true)} retry={sendAttempt > 0}
      onSend={() => {
        setCloud("sending");
        setSendAttempt(attempt => attempt + 1);
      }} />}
    {manual && result && preview && lastPage.current && <ManualSelection key={result.scan} scan={result.scan}
      file={lastPage.current.file} area={lastPage.current.area} photoUrl={preview.url}
      arrows={result.arrows} width={preview.width} height={preview.height}
      boxes={boxesFromAuto(result, result.tabs)} header={result.header} pageNumber={label} setPageNumber={setLabel} books={library.books} />}
    {result && !manual && <section><h2>Transcription</h2><p className="source">Inference source · {inferenceSourceLabel(result.source)}</p>
      <dl>
        {result.passages.map((p, i) => {
          const notes = result.notes.filter(note => result.links.get(note.id) === p.id);
          return <Fragment key={p.id}><dt>Marked passage {i + 1}{p.needsReview && " · held for review"}</dt>
            <dd><span>{p.text}</span>{notes.length > 0 && <>
              <p className="linked-note-label">{notes.length === 1 ? "Handwritten note" : "Handwritten notes"}</p>
              <ul aria-label="Linked handwritten notes" className="page-notes">
              {notes.map(note => <li key={note.id}>{note.text}</li>)}
              </ul></>}</dd></Fragment>;
        })}
        {unlinked.length > 0 && <><dt>Unlinked notes</dt><dd><ul className="page-notes">
          {unlinked.map(note => <li key={note.id}>{note.text}</li>)}
        </ul></dd></>}
        <dt>Running header</dt><dd>{result.header || "—"}</dd>
        <dt>Page number</dt><dd>{label || "—"}</dd>
      </dl>
      {sendAttempt > 0 ? <CloudEnrichment onEdition={setEdition} key={sendAttempt} scan={result.scan} passage={result.passage} header={result.header} onCloud={setCloud} />
        : <BookDetails message="Send the printed passage to Cloud AI for book lookup, or enter a title below." />}
      <SavePage key={result.scan} scan={result.scan} books={library.books} matched={edition} draft={{ label, header: result.header, items: [
        ...passages.map(({ id, text }) => ({ id, text, kind: "passage" as const })),
        ...result.notes.map(({ id, text }) => ({ id, text, kind: "note" as const, passageId: result.links.get(id) })),
      ] }} setLabel={setLabel} omissions={held.length ? "Held passages excluded from this save: " + held.join(", ") + "." : undefined} />
    </section>}
    <SavedBooks library={library} />
  </main>;
}
