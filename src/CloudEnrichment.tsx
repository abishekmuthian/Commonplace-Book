import { useEffect, useState } from "react";
import { enrichPassage } from "./ai/hybrid";
import type { CloudState } from "./HybridFlight";

import { BookDetails } from "./BookDetails";
import { PassageNotesError } from "./ai/prompts";
import { record } from "./diagnostics";
import { inferenceSourceLabel } from "./inference-source";

import type { Edition } from "./library";

type Props = { onEdition: (book?: Edition) => void; scan: string; passage: string; header: string; onCloud?: (state: CloudState) => void };

export function CloudEnrichment({ scan, passage, header, onCloud, onEdition }: Props) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof enrichPassage>>>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    record(scan, "cloud", "started");
    void enrichPassage(passage, header).then(notes => {
      record(scan, "cloud", "succeeded");
      if (!active) return;
      setResult(notes);
      onCloud?.("sent");
    }, reason => {
      record(scan, "cloud", "failed", reason, { reason: reason instanceof PassageNotesError ? reason.reason : "request_error" });
      if (!active) return;
      onCloud?.("idle");
      setError(reason instanceof Error && reason.message ? reason.message : "Cloud AI could not process this passage.");
    });
    return () => { active = false; };
  }, [scan, passage, header, onCloud, attempt]);

  return <>
    <section aria-label="Passage notes">
      <h3>Passage notes</h3>
      <p role="status">{error || (result ? result.text : "Processing printed text with Cloud AI…")}</p>
      {result && <p className="source">Inference source · {inferenceSourceLabel(result.source)}</p>}
      {error && !onCloud && <button onClick={() => {
        setError("");
        setAttempt(value => value + 1);
      }}>Retry Cloud AI</button>}
    </section>
    {result ? <BookDetails onEdition={onEdition} scan={scan} passage={passage} header={header} title={result.title} author={result.author} />
      : <BookDetails message={error ? "Retry Cloud AI to look up the book." : "Book lookup starts after the passage notes are ready."} />}
  </>;
}
