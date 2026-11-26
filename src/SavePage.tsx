import { useId, useState } from "react";
import { savePage, type Edition, type Books, type PageDraft, type Conflict } from "./library";
import { record } from "./diagnostics";
import { PageContents } from "./SavedBooks";

type Props = {
  scan: string; matched?: Edition; books: Books; draft: PageDraft; setLabel: (label: string) => void;
  reading?: boolean; omissions?: string;
};

export function SavePage({ scan, matched, books, draft, setLabel, reading, omissions }: Props) {
  const bookInput = useId();
  const [choice, setChoice] = useState<string>();
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ snapshot: string; message?: string; conflicts?: Conflict[]; saved?: boolean }>();
  const selected = choice && choice !== "matched" ? choice : matched ? "matched" : "manual";
  const edition = selected === "manual" ? { title: title.trim(), author: author.trim() }
    : selected === "matched" ? matched : books[selected]?.edition;
  const snapshot = JSON.stringify([draft, selected, edition]);
  const current = outcome?.snapshot === snapshot ? outcome : undefined;
  const conflicts = current?.conflicts;
  const ready = !!edition?.title && !!draft.label.trim() && draft.items.length > 0 && !reading && !busy;

  async function submit(confirmed?: Conflict) {
    if (!ready || !edition) return;
    setBusy(true);
    record(scan, "page_save", "started");
    try {
      const conflicts = await savePage(edition, { ...draft, label: draft.label.trim() }, confirmed);
      record(scan, "page_save", conflicts ? "skipped" : "succeeded", undefined, conflicts ? { reason: "replacement_required" } : {});
      setOutcome(conflicts ? { snapshot, conflicts } : { snapshot, saved: true, message: "Saved." });
    } catch (error) {
      // RTDB writes supply a code. A denied get() can return only an error message.
      const denied = error instanceof Error && (("code" in error && error.code === "PERMISSION_DENIED") ||
        /\bpermission[ _]denied\b/i.test(error.message));
      record(scan, "page_save", "failed", error, { reason: denied ? "permission_denied" : "request_error" });
      setOutcome({ snapshot, message: denied
        ? "Firebase denied access to your saved library. Keep this tab open and retry after the database permissions are checked."
        : "Could not save the page. Check your connection and database setup, then try again." });
    } finally { setBusy(false); }
  }

  return <section aria-label="Save page" className="save-page">
    <h3>Save page</h3>
    <p>Save the passages and transcribed annotations to your Firebase library. The photo and crops stay on this device.</p>
    <label htmlFor={bookInput}>Book</label>
    <select id={bookInput} value={selected} onChange={event => setChoice(event.target.value)}>
      {matched && <option value="matched">{matched.title} · identified edition</option>}
      <option value="manual">Enter book details</option>
      {Object.entries(books).map(([id, { edition: book }]) => <option key={id} value={id}>{[book.title, book.author, book.isbn].filter(Boolean).join(" · ")}</option>)}
    </select>
    {selected === "manual" && <div className="review-fields">
      <label>Book title<input value={title} onChange={event => { setChoice("manual"); setTitle(event.target.value); }} /></label>
      <label>Author (optional)<input value={author} onChange={event => { setChoice("manual"); setAuthor(event.target.value); }} /></label>
    </div>}
    <label>Page number<input value={draft.label} onChange={event => setLabel(event.target.value)} /></label>
    {omissions && <p>{omissions}</p>}
    {reading ? <p role="status">Waiting for box reads…</p> : !draft.items.length && <p>Read a passage or annotation to save this page.</p>}
    {conflicts ? <>
      <p>Page {draft.label.trim()} is already saved in {edition?.title}. {conflicts.length > 1
        ? "Choose the saved version to replace." : "Replace this saved version?"}</p>
      {conflicts.map((version, index) => <div key={version.bookId}>
        <PageContents page={version.page} />
        <div className="actions">
          <button disabled={!ready} onClick={() => void submit(version)}>{conflicts.length === 1
            ? "Replace saved page" : `Replace version ${index + 1}`}</button>
          {index === conflicts.length - 1 && <button disabled={busy} onClick={() => setOutcome(undefined)}>Cancel replacement</button>}
        </div>
      </div>)}
    </> : <button disabled={!ready || current?.saved} onClick={() => void submit()}>{busy ? "Saving…" : "Save page"}</button>}
    <p role="status">{current?.message}</p>
  </section>;
}
