import { Fragment, useEffect, useRef, useState } from "react";
import { startShelfTrace } from "./diagnostics";
import { LibraryOperation, type Recovery } from "./library-operation";
import { LibraryRecovery } from "./LibraryRecovery";
import { BookCover } from "./BookCover";
import { kindLabels } from "./ai/annotations";
import { bookResult, deleteBook, deletePage, searchWords, watchPages, type Books, type LibraryPage, type PagesByBook, type SavedPage, type useLibrary } from "./library";

export function PageContents({ page }: { page: SavedPage }) {
  const passages = page.items.filter(item => item.kind === "passage");
  const other = page.items.filter(item => item.kind !== "passage" && !item.passageId);
  return <dl>
    {page.header && <><dt>Running header</dt><dd>{page.header}</dd></>}
    {passages.map((passage, i) => <Fragment key={passage.id}>
      <dt>Passage {i + 1}</dt><dd>{passage.text}</dd>
      {page.items.filter(item => item.passageId === passage.id).map(note =>
        <Fragment key={note.id}><dt>{kindLabels[note.kind]}</dt><dd>{note.text || "Unlabeled"}</dd></Fragment>)}
    </Fragment>)}
    {other.map(note => <Fragment key={note.id}><dt>{kindLabels[note.kind]} · unlinked</dt><dd>{note.text}</dd></Fragment>)}
  </dl>;
}

type Target = { groupId: string; name: string; page?: LibraryPage };

function ShelfResults({ uid, books, words, open, toggle, requestDelete, disabled }: {
  uid?: string; books: Books; words: string[]; open?: string; toggle: (id?: string) => void;
  requestDelete: (target: Target, trigger: HTMLButtonElement) => void; disabled: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; pages?: PagesByBook; error?: boolean }>();
  const groups = Object.entries(books).sort(([, a], [, b]) => a.edition.title.localeCompare(b.edition.title));
  // Subscribe by storage ID. Editing a query or expanding a search result
  // doesn't change the subscription when the same books are in scope.
  const ids = JSON.stringify((words.length ? groups.flatMap(([, group]) => group.ids) : books[open ?? ""]?.ids ?? []).slice().sort());
  useEffect(() => {
    setLoaded(undefined);
    if (!uid || ids === "[]") return;
    let active = true;
    const stop = watchPages(uid, JSON.parse(ids), pages => {
      if (active) setLoaded({ key: ids, pages });
    }, () => {
      if (active) setLoaded({ key: ids, error: true });
      active = false;
    });
    return () => { active = false; stop(); };
  }, [uid, ids, attempt]);
  const current = loaded?.key === ids ? loaded : undefined;
  const loading = ids !== "[]" && !current;
  const results = groups.flatMap(([id, group]) => {
    const result = bookResult(group, current?.pages, words);
    return result ? [{ id, group, ...result }] : [];
  });
  return <>
    {current?.error && <p role="status">Could not load pages. <button onClick={() => {
      setLoaded(undefined); setAttempt(value => value + 1);
    }}>Retry pages</button></p>}
    {loading && <p role="status">Loading pages…</p>}
    {!groups.length ? <p>No saved books yet.</p>
      : !loading && !current?.error && !results.length && <p role="status">No matching books or pages.</p>}
    {results.map(({ id, group, pages, metadataMatch }) => {
      const book = group.edition;
      const name = [book.title, book.author].filter(Boolean).join(" · ");
      return <div className="library-edition" key={id}>
        <button className="library-book" aria-expanded={id === open} onClick={() => toggle(open === id ? undefined : id)}>
          <BookCover key={JSON.stringify(book.covers)} book={book} />
          <span><strong>{book.title}</strong>{book.author && <small>{book.author}</small>}</span>
        </button>
        {!metadataMatch && <p className="source">Matching pages · {[...new Set(pages.map(p => p.label))].join(", ")}</p>}
        {id === open && <>
          <p className="source">{[book.publisher, book.year, book.isbn && "ISBN " + book.isbn].filter(Boolean).join(" · ")}</p>
          <button disabled={disabled} onClick={e => requestDelete({ groupId: id, name }, e.currentTarget)}>Delete book</button>
          {current?.pages && !pages.length && <p>No saved pages yet.</p>}
          {pages.map(page => <article key={page.bookId + "/" + page.pageId}>
            <h3>Page {page.label}</h3><PageContents page={page} />
            <button disabled={disabled} onClick={e => requestDelete({ groupId: id, name, page }, e.currentTarget)}>Delete page</button>
          </article>)}
        </>}
      </div>;
    })}
  </>;
}

function LibraryShelf({ library }: { library: ReturnType<typeof useLibrary> }) {
  const [query, setQuery] = useState("");
  const [browseOpen, setBrowseOpen] = useState<string>();
  const [searchOpen, setSearchOpen] = useState<string>();
  const [target, setTarget] = useState<Target>();
  const [changed, setChanged] = useState(false);
  const [recovery, setRecovery] = useState<Recovery>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const words = searchWords(query);
  const label = target?.page ? `page ${target.page.label} of ${target.name}` : target?.name;
  useEffect(() => { if (target) cancel.current?.focus(); }, [target]);

  function closeConfirmation() {
    setTarget(undefined);
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : search.current)?.focus());
  }

  async function confirm() {
    if (busy || !target || !library.uid) return;
    const uid = library.uid;
    setBusy(true);
    setMessage("");
    try {
      if (target.page) {
        const page = target.page;
        const op = new LibraryOperation(startShelfTrace(), "page_delete", setRecovery);
        const latest = await op.run(() => deletePage(op, uid, page));
        if (latest) {
          setTarget({ ...target, page: latest });
          setChanged(true);
          return;
        }
      } else {
        const group = library.books[target.groupId];
        if (!group) {
          setMessage("This book has already been removed.");
          closeConfirmation();
          return;
        }
        const op = new LibraryOperation(startShelfTrace(), "book_delete", setRecovery);
        await op.run(() => deleteBook(op, uid, group.ids));
      }
      setMessage(`Deleted ${label}.`);
      closeConfirmation();
    } catch {
      setMessage("Could not delete. Check your connection and database permissions, then try again.");
    } finally { setBusy(false); }
  }

  return <>
    <label>Search saved books<input ref={search} type="search" value={query} onChange={e => {
      setQuery(e.target.value);
      if (!searchWords(e.target.value).length) setSearchOpen(undefined);
    }} /></label>
    {target && <div className="library-confirm" role="group" aria-label="Confirm deletion">
      {changed && <p role="status">This page changed. Review the updated page before deleting it.</p>}
      <p>{target.page ? `Delete ${label}?` : `Delete ${label} and every saved page in this book, including pages hidden by search?`}</p>
      {target.page && <PageContents page={target.page} />}
      <div className="actions">
        <button ref={cancel} disabled={busy} onClick={() => { setMessage(""); closeConfirmation(); }}>Cancel</button>
        <button disabled={busy} onClick={() => void confirm()}>{busy ? "Deleting…" : "Confirm deletion"}</button>
      </div>
    </div>}
    <LibraryRecovery state={recovery} />
    <p role="status">{message}</p>
    {library.error ? <p role="status">{library.error} <button onClick={library.retry}>Retry library</button></p>
      : library.loading ? <p role="status">Loading saved books…</p>
      : <ShelfResults uid={library.uid} books={library.books} words={words} open={words.length ? searchOpen : browseOpen}
        toggle={words.length ? setSearchOpen : setBrowseOpen} disabled={!!target}
        requestDelete={(next, button) => {
          trigger.current = button; setMessage(""); setChanged(false); setTarget(next);
        }} />}
  </>;
}

export function SavedBooks({ library }: { library: ReturnType<typeof useLibrary> }) {
  return <section aria-label="Saved books" className="saved-books">
    <h2>Saved books</h2>
    <p className="source">Your library opens in this Chrome profile on this site. Clearing site data loses access.</p>
    <LibraryShelf key={library.uid} library={library} />
  </section>;
}
