import { useEffect, useState } from "react";
import { AIError } from "firebase/ai";
import { lookupBook } from "./ai/hybrid";

import { nextLookupAttempt, record } from "./diagnostics";

import type { Edition } from "./library";
import { BookCover } from "./BookCover";

type Props = { onEdition: (book?: Edition) => void; scan: string; passage: string; header: string; title: string; author: string };

export function BookDetails(props: Props | { message: string }) {
  return <section aria-label="Book details">
    <h3>Book details</h3>
    {"message" in props ? <p className="source">{props.message}</p> : <BookLookup {...props} />}
  </section>;
}

function BookLookup({ scan, passage, header, title, author, onEdition }: Props) {
  const [book, setBook] = useState<Awaited<ReturnType<typeof lookupBook>> & { attempt: number }>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setBook(undefined);
    onEdition(undefined);
    setError("");
    const run = { attempt: nextLookupAttempt(scan) };
    record(scan, "book_lookup", "started", undefined, { ...run, hasHeader: !!header.trim(), hasPassage: !!passage.trim(),
      hasTitleHint: !!title, hasAuthorHint: !!author });
    void lookupBook(passage, header, title, author).then(result => {
      record(scan, "book_lookup", result.reason === "matched" ? "succeeded" : "failed", undefined,
        { ...run, reason: result.reason, sourceCount: result.sources.length });
      if (result.reason === "matched") {
        // Record which cover candidates exist and why, never their URLs or identifiers.
        const coverSources = result.covers.map(cover => cover.source);
        record(scan, "book_cover", coverSources.length ? "started" : "skipped", undefined,
          { ...run, ...result.coverClues, coverSources, reason: coverSources.length ? undefined : "no_candidates" });
      }
      if (active) {
        setBook({ ...result, attempt: run.attempt });
        if (result.reason === "matched") {
          const { title, author, publisher, year, isbn, covers } = result;
          onEdition({ title, author, publisher, year, isbn, covers });
        }
      }
    }, (reason: unknown) => {
      record(scan, "book_lookup", "failed", reason, { ...run, reason: "request_error" });
      if (!active) return;
      if (reason instanceof AIError && reason.customErrorData?.status === 429) {
        setError("Cloud AI has reached its Gemini API quota. Check the project’s rate limits and retry when quota is available.");
      } else {
        setError(reason instanceof Error ? reason.message : "Cloud AI could not look up this book.");
      }
    });
    return () => { active = false; onEdition(undefined); };
  }, [scan, passage, header, title, author, attempt, onEdition]);

  const status = error || "Looking up book details…";

  return <>
    {book?.reason === "matched" ? <div className="book-edition" role="status">
      <BookCover key={book.attempt} book={book} onResult={(ok, detail) =>
        record(scan, "book_cover", ok ? "succeeded" : "failed", undefined, { attempt: book.attempt, ...detail })} />
      <div className="book-imprint">
        <strong>{book.title}</strong>
        {book.author && <p>{book.author}</p>}
        <p>{[book.publisher, book.year].filter(Boolean).join(" · ")}</p>
        {book.isbn && <p>ISBN {book.isbn}</p>}
      </div>
    </div> : <p role="status">{book ? book.reason === "no_match" ? "No clear book match."
      : "Book details could not be verified from a source." : status}</p>}
    {(error || book?.reason === "empty_response" || book?.reason === "missing_sources") && <button onClick={() => setAttempt(value => value + 1)}>Retry book lookup</button>}
  </>;
}
