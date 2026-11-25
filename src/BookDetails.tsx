import { useEffect, useState } from "react";
import { AIError } from "firebase/ai";
import { lookupBook } from "./ai/hybrid";

import { nextLookupAttempt, record } from "./diagnostics";

type Props = { scan: string; passage: string; header: string; title: string; author: string };

export function BookDetails(props: Props | { message: string }) {
  return <section aria-label="Book details">
    <h3>Book details</h3>
    {"message" in props ? <p className="source">{props.message}</p> : <BookLookup {...props} />}
  </section>;
}

function BookLookup({ scan, passage, header, title, author }: Props) {
  const [book, setBook] = useState<Awaited<ReturnType<typeof lookupBook>> & { attempt: number }>();
  const [attempt, setAttempt] = useState(0);
  const [coverIndex, setCoverIndex] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setBook(undefined);
    setCoverIndex(0);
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
      if (active) setBook({ ...result, attempt: run.attempt });
    }, (reason: unknown) => {
      record(scan, "book_lookup", "failed", reason, { ...run, reason: "request_error" });
      if (!active) return;
      if (reason instanceof AIError && reason.customErrorData?.status === 429) {
        setError("Cloud AI has reached its Gemini API quota. Check the project’s rate limits and retry when quota is available.");
      } else {
        setError(reason instanceof Error ? reason.message : "Cloud AI could not look up this book.");
      }
    });
    return () => { active = false; };
  }, [scan, passage, header, title, author, attempt]);

  const status = error || "Looking up book details…";
  const cover = book?.covers[coverIndex];

  return <>
    {book?.reason === "matched" ? <div className="book-edition" role="status">
      {cover && <img key={cover.url} className="book-cover" src={cover.url}
        alt={`Cover of ${book.title}`} referrerPolicy="no-referrer"
        // Image size shows placeholders served as successful images, such as Google Books' "image not available".
        onLoad={event => {
          const size = { imageWidth: event.currentTarget.naturalWidth, imageHeight: event.currentTarget.naturalHeight };
          // Google Books serves an unknown volume as a 128 × 170 "image not available" picture, not an error.
          const placeholder = cover.source.startsWith("google_books") && size.imageWidth === 128 && size.imageHeight === 170;
          record(scan, "book_cover", placeholder ? "failed" : "succeeded", undefined,
            { attempt: book.attempt, coverSource: cover.source, ...size, reason: placeholder ? "placeholder" : undefined });
          if (placeholder) setCoverIndex(coverIndex + 1);
        }}
        onError={() => {
          record(scan, "book_cover", "failed", undefined, { attempt: book.attempt, coverSource: cover.source });
          setCoverIndex(coverIndex + 1);
        }} />}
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
