import { Fragment, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { extractEntry, initDeviceModel, preparePhoto, type PageArea } from "./ai/hybrid";
import { ExtractionResponseError } from "./ai/prompts";
import { ManualSelection } from "./ManualSelection";
import { boxesFromAuto } from "./ai/annotations";
import { findEdgeTabs, type TabCandidate } from "./ai/page-tabs";
import { CloudEnrichment } from "./CloudEnrichment";
import { HybridFlight, type CloudState } from "./HybridFlight";
import { downloadLog, record, startScan } from "./diagnostics";
import "./style.css";

function App() {
  const [ready, setReady] = useState(false);
  const [manual, setManual] = useState(false);
  const lastPage = useRef<{ file: File; area?: PageArea }>(undefined);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof extractEntry>> & { scan: string; tabs: TabCandidate[] }>();
  const [preview, setPreview] = useState<{ url: string; width: number; height: number }>();
  const [cloud, setCloud] = useState<CloudState>("idle");
  const previous = useRef<{ url?: string; crops?: ImageBitmap[] }>({});
  const [widePhoto, setWidePhoto] = useState<File>();
  const [localRead, setLocalRead] = useState<AbortController>();
  async function run(file?: File, area?: PageArea) {
    const scan = file ? startScan() : undefined;
    let stage: "photo" | "extraction" = "photo";
    setBusy(true);
    setResult(undefined);
    setManual(false);
    setCloud("idle");
    try {
      if (file && scan) {
        if (previous.current.url) URL.revokeObjectURL(previous.current.url);
        previous.current.crops?.forEach(crop => crop.close());
        previous.current = {};
        setPreview(undefined);
        if (!area) setWidePhoto(undefined);
        const photo = await preparePhoto(file, area);
        record(scan, "photo", "succeeded");
        if (!photo) {
          setWidePhoto(file);
          setStatus("For an open book, read one page at a time. For a single wide page, choose the whole photo.");
          record(scan, "extraction", "skipped", undefined, { reason: "awaiting_page_selection" });
          return;
        }
        stage = "extraction";
        lastPage.current = { file, area };
        record(scan, stage, "started", undefined, { area: area ?? "whole" });
        previous.current.url = photo.previewUrl;
        setPreview({ url: photo.previewUrl, width: photo.canvas.width, height: photo.canvas.height });
        setStatus("Reading your page on this device…");
        try {
          const controller = new AbortController();
          setLocalRead(controller);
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
            noteBoxes: entry.notes.map(note => note.box), passageBox: entry.passageBoxes[0], passageText: entry.passageTexts[0],
            passageBoxes: entry.passageBoxes, passageTexts: entry.passageTexts,
            linkedNoteCount: entry.links.size, textLink: entry.textLink,
          });
          if (!entry.passage) record(scan, "cloud", "skipped");
          // Edge tabs are found locally from the same downscaled photo, for manual selection to pre-draw.
          setResult({ ...entry, scan, tabs: findEdgeTabs(photo.canvas) });
        } finally {
          photo.bitmap.close();
        }
        setStatus("Page read. Your photo and handwriting stayed on this device.");
      } else {
        setStatus("Preparing the local model…");
        await initDeviceModel(progress => setStatus("Downloading model · " + Math.round(progress * 100) + "%"));
        setReady(true);
        setStatus("Ready to read a page.");
      }
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError";
      if (scan) record(scan, stage, "failed", error, {
        reason: cancelled ? "aborted" : error instanceof ExtractionResponseError ? error.reason : "request_error",
      });
      if (file) setPreview(undefined);
      if (cancelled) setStatus("Reading stopped. Choose another page or photo.");
      else if (stage === "extraction" && !(error instanceof ExtractionResponseError)) {
        setStatus("Chrome could not finish reading this page. Try one page or a closer crop with fewer annotations.");
      } else setStatus(error instanceof Error ? error.message : "Chrome could not complete this step.");
    } finally {
      setLocalRead(undefined);
      setBusy(false);
    }
  }
  const unlinked = result?.notes.filter(note => !result.links.has(note.id)) ?? [];
  return <main>
    <header><a href="/" aria-label="Commonplace Book home"><img src="/logo-with-name.svg" alt="Commonplace Book" width="250" height="104"/></a></header>
    <h1>Read a <span>marked</span> page</h1>
    <p>Choose a page photo with its margins. Automatic selection links handwritten notes to marked passages using arrows and their positions on the page. If it gets them wrong, draw your own boxes around them.</p>
    <section aria-label="Page capture">
      {ready ? <label>Page photo <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void run(file);
      }}/></label> : <button disabled={busy} onClick={() => void run()}>Prepare local model</button>}
      {widePhoto && <fieldset className="page-area" disabled={busy}>
        <legend>Read from this photo</legend>
        <button onClick={() => void run(widePhoto, "left")}>Left page</button>
        <button onClick={() => void run(widePhoto, "right")}>Right page</button>
        <button onClick={() => void run(widePhoto, "whole")}>Whole photo</button>
      </fieldset>}
      {localRead && <button onClick={() => localRead.abort()}>Stop reading</button>}
      <p role="status">{status}</p>
      <details><summary>Chrome setup</summary><p>Use desktop Google Chrome 139 or later. Enable the multimodal Prompt API at <code>chrome://flags/#prompt-api-for-gemini-nano-multimodal-input</code>, relaunch Chrome, and check the model at <code>chrome://on-device-internals</code>.</p></details>
    </section>
    {preview && !manual && <HybridFlight key={preview.url} previewUrl={preview.url} width={preview.width} height={preview.height} cloud={cloud}
      result={result} />}
    {manual && result && preview && lastPage.current && <ManualSelection key={result.scan} scan={result.scan}
      file={lastPage.current.file} area={lastPage.current.area} photoUrl={preview.url}
      arrows={result.arrows} width={preview.width} height={preview.height}
      boxes={boxesFromAuto(result, result.tabs)} header={result.header} pageNumber={result.pageNumber} />}
    {result && !manual && <section><h2>Transcription</h2><p className="source">Inference source · {result.source ?? "Unreported by SDK"}</p>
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
        <dt>Page number</dt><dd>{result.pageNumber || "—"}</dd>
      </dl>
      {result.needsReview && <p role="status">Chrome held the marked text that matches handwriting. Draw your own boxes to review it.</p>}
      {result.passage ? <CloudEnrichment scan={result.scan} passage={result.passage} header={result.header} onCloud={setCloud} />
        : !result.needsReview && <p>No printed passage found. Cloud AI skipped. Draw your own boxes to choose one.</p>}
      <button onClick={() => setManual(true)}>Draw my own boxes</button>
    </section>}
    <section aria-label="Settings"><details><summary>Settings</summary>
      <p>Download diagnostic events for the last 20 scans in this browser. The log contains timestamps, processing steps, lookup attempts, which clues were present, which cover sources were tried and the loaded image sizes, whether the photo regions were used, source counts, outcomes and available error codes.</p>
      <button onClick={downloadLog}>Download log</button>
    </details></section>
  </main>;
}
createRoot(document.getElementById("root")!).render(<App/>);
