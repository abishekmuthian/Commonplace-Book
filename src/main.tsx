import { useState } from "react";
import { createRoot } from "react-dom/client";
import { extractEntry, initDeviceModel } from "./ai/hybrid";
import { CloudEnrichment } from "./CloudEnrichment";
import "./style.css";

function App() {
  const [cloudOpen, setCloudOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof extractEntry>>>();
  async function run(file?: File) {
    setBusy(true);
    setResult(undefined);
    setCloudOpen(false);
    try {
      if (file) {
        setStatus("Reading your page on this device…");
        setResult(await extractEntry(file));
        setStatus("Page read.");
      } else {
        setStatus("Preparing the local model…");
        await initDeviceModel(progress => setStatus("Downloading model · " + Math.round(progress * 100) + "%"));
        setReady(true);
        setStatus("Ready to read a page.");
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Chrome could not complete this step.");
    } finally {
      setBusy(false);
    }
  }
  return <main>
    <header><a href="/" aria-label="Commonplace Book home"><img src="/logo-with-name.svg" alt="Commonplace Book" width="250" height="104"/></a></header>
    <h1>Read a <span>marked</span> page</h1>
    <p>Choose a close crop of a book page to transcribe your handwriting and the passage you underlined.</p>
    <section aria-label="Page capture">
      {ready ? <label>Page photo <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void run(file);
      }}/></label> : <button disabled={busy} onClick={() => void run()}>Prepare local model</button>}
      <p role="status">{status}</p>
      <details><summary>Chrome setup</summary><p>Use desktop Google Chrome 139 or later. Enable the multimodal Prompt API at <code>chrome://flags/#prompt-api-for-gemini-nano-multimodal-input</code>, relaunch Chrome, and check the model at <code>chrome://on-device-internals</code>.</p></details>
    </section>
    {result && <section><h2>Transcription</h2><p className="source">Inference source · {result.source ?? "Unreported by SDK"}</p><dl>{result.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value || "—"}</dd></div>)}</dl>
      <button aria-expanded={cloudOpen} onClick={() => setCloudOpen(!cloudOpen)}>{cloudOpen ? "Close Cloud AI" : "Use Cloud AI"}</button>
      {cloudOpen && <CloudEnrichment passage={result.fields.find(field => field.key === "underlined_passage")?.value ?? ""}
        header={result.fields.find(field => field.key === "page_header")?.value ?? ""} />}
    </section>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<App/>);
