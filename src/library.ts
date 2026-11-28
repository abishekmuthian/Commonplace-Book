import { getAuth, onAuthStateChanged } from "firebase/auth";
import { child, get, onValue, ref, runTransaction, update } from "firebase/database";
import { useEffect, useState } from "react";
import type { BoxKind } from "./ai/annotations";
import type { CoverSource } from "./ai/hybrid";
import { configureFirebase } from "./firebase";
import { currentReader, readerDatabase } from "./firebase-session";
import { LibraryOperation, serverValue } from "./library-operation";

export type Edition = {
  title: string; author?: string; publisher?: string; year?: string; isbn?: string;
  covers?: { url: string; source: CoverSource }[];
};
export type PageItem = { id: string; kind: BoxKind; text: string; passageId?: string };
export type PageDraft = { label: string; header: string; items: PageItem[] };
export type SavedPage = PageDraft & { revision: number };
type BookGroup = { edition: Edition; ids: string[]; editions: Edition[] };
export type Books = Record<string, BookGroup>;
export type Conflict = { uid: string; bookId: string; pageId: string; page: SavedPage };
export type LibraryPage = SavedPage & { bookId: string; pageId: string };

function identity(edition: Edition) {
  return JSON.stringify([normal(edition.title), normal(edition.author ?? "")]);
}

function groupBooks(records: Record<string, Edition>): Books {
  const groups: Books = {};
  for (const id of Object.keys(records).sort()) {
    const edition = records[id];
    const group = groups[identity(edition)] ??= { edition, ids: [], editions: [] };
    group.ids.push(id);
    group.editions.push(edition);
    if (!group.edition.covers?.length && edition.covers?.length) group.edition = edition;
  }
  return groups;
}

export function useLibrary() {
  const [state, setState] = useState<{ books: Books; uid?: string; error?: string; loading?: boolean }>({ books: {}, loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stopBooks = () => {};
    let stopAuth = () => {};
    try {
      const database = readerDatabase();
      stopAuth = onAuthStateChanged(getAuth(configureFirebase()), user => {
        stopBooks();
        setState({ books: {}, loading: !!user });
        if (user) stopBooks = onValue(ref(database, `libraries/${user.uid}/books`), snap => {
          setState({ books: groupBooks(snap.val() ?? {}), uid: user.uid });
        }, () => setState({ books: {}, error: "Could not load saved books. Check the connection and database permissions." }));
      });
    } catch (error) {
      setState({ books: {}, error: error instanceof Error ? error.message : "Could not open saved books." });
    }
    return () => { stopAuth(); stopBooks(); };
  }, [attempt]);
  return { ...state, retry: () => setAttempt(value => value + 1) };
}

const normal = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
async function key(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function savePage(op: LibraryOperation, edition: Edition, draft: PageDraft, confirmed?: Conflict): Promise<Conflict[] | undefined> {
  const database = readerDatabase();
  const { uid } = await op.read("auth", currentReader());
  const library = ref(database, `libraries/${uid}`);
  const records: Record<string, Edition> = (await op.read("books", get(child(library, "books")))).val() ?? {};
  const bookKey = identity(edition);
  const canonicalId = await key(bookKey);
  const ids = groupBooks(records)[bookKey]?.ids ?? [canonicalId];
  const pageId = await key(normal(draft.label));
  if (confirmed && (confirmed.uid !== uid || !ids.includes(confirmed.bookId) || confirmed.pageId !== pageId)) {
    throw new Error("The saved page changed. Save the page again.");
  }
  const bookId = confirmed?.bookId ?? (ids.includes(canonicalId) ? canonicalId : ids[0]);
  const pagePath = `pages/${bookId}/${pageId}`;
  async function readVersions() {
    const versions = await Promise.all(ids.map(async id => {
      const page: SavedPage | null = (await get(child(library, `pages/${id}/${pageId}`))).val();
      return page && { uid, bookId: id, pageId, page };
    }));
    return versions.filter((version): version is Conflict => version !== null);
  }
  const versions = await op.read("versions", readVersions());
  const revision = confirmed?.page.revision ?? 0;
  if (!confirmed && versions.length) return versions;
  if (confirmed && versions.find(version => version.bookId === bookId)?.page.revision !== revision) {
    if (versions.length) return versions;
    throw new Error("The saved page was removed. Save the page again.");
  }

  // A held passage or an unread manual box may still have a linked note.
  // Keep the note as an unlinked annotation when its target is absent from the save.
  const passageIds = new Set(draft.items.filter(item => item.kind === "passage").map(item => item.id));
  const items = draft.items.map(({ id, text, kind, passageId }) => {
    if (passageId && passageIds.has(passageId)) return { id, text, kind, passageId };
    return { id, text, kind };
  });
  const submitted = { ...draft, items, revision: revision + 1 };
  const changes: Record<string, unknown> = { [pagePath]: submitted };
  // Write a complete edition on creation, including when two tabs first save the same book.
  const stored = records[bookId];
  const fields = Object.entries(edition).filter(([, value]) => value && (!Array.isArray(value) || value.length));
  if (!stored) {
    changes[`books/${bookId}`] = Object.fromEntries(fields);
  } else if (!stored.isbn || stored.isbn === edition.isbn) {
    for (const [field, value] of fields) {
      if (!stored[field as keyof Edition]) changes[`books/${bookId}/${field}`] = value;
    }
  }
  try {
    await op.write(update(library, changes), async signal => {
      const saved: SavedPage | null = await serverValue(uid, pagePath, signal);
      return saved?.revision === submitted.revision && saved.label === submitted.label && saved.header === submitted.header
        && Array.isArray(saved.items) && saved.items.length === items.length && items.every((item, i) => {
          const actual = saved.items[i];
          return actual?.id === item.id && actual.kind === item.kind && actual.text === item.text && actual.passageId === item.passageId;
        });
    });
  } catch (error) {
    // A concurrent save can win between the read and the write. Rules check the revision atomically.
    const current = await op.read("versions", readVersions());
    if (current.some(version => version.bookId === bookId && version.page.revision !== revision)) return current;
    throw error;
  }
}

export async function deletePage(op: LibraryOperation, uid: string, page: LibraryPage) {
  const path = `pages/${page.bookId}/${page.pageId}`;
  const target = ref(readerDatabase(), `libraries/${uid}/${path}`);
  const result = await op.write(runTransaction(target, (current: SavedPage | null) => {
    if (!current || current.revision === page.revision) return null;
    return undefined;
  }, { applyLocally: false }), async signal => await serverValue(uid, path, signal, true) === null);
  if (!result || result.committed) return;
  const latest: SavedPage | null = result.snapshot.val();
  if (latest) return { ...latest, bookId: page.bookId, pageId: page.pageId };
}

export async function deleteBook(op: LibraryOperation, uid: string, ids: string[]) {
  const changes: Record<string, null> = {};
  for (const id of ids) {
    changes[`books/${id}`] = null;
    changes[`pages/${id}`] = null;
  }
  await op.write(update(ref(readerDatabase(), `libraries/${uid}`), changes), async signal => {
    const branches = await Promise.all(Object.keys(changes).map(path => serverValue(uid, path, signal, true)));
    return branches.every(value => value === null);
  });
}

export type PagesByBook = Map<string, LibraryPage[]>;
export function watchPages(uid: string, ids: string[], receive: (pages: PagesByBook) => void, failed: () => void) {
  const byBook: PagesByBook = new Map();
  const stops = ids.map(bookId => onValue(ref(readerDatabase(), `libraries/${uid}/pages/${bookId}`), snap => {
    const records: Record<string, SavedPage> = snap.val() ?? {};
    byBook.set(bookId, Object.entries(records).map(([pageId, page]) => ({ ...page, bookId, pageId })));
    if (byBook.size === ids.length) receive(new Map(byBook));
  }, failed));
  return () => stops.forEach(stop => stop());
}

export function searchWords(query: string) {
  const normalized = normal(query).replace(/\b97[89](?:[ -]*\d){10}\b/g, isbn => isbn.replace(/[ -]/g, ""));
  return normalized ? normalized.split(" ") : [];
}

export function bookResult(group: BookGroup, pagesByBook: PagesByBook | undefined, words: string[]) {
  const pages = group.ids.flatMap(id => pagesByBook?.get(id) ?? []).sort((a, b) => compareLabels(a.label, b.label));
  const metadata = normal(group.editions.map(e => [e.title, e.author, e.publisher, e.year, e.isbn].join(" ")).join(" "));
  const remaining = words.filter(word => !metadata.includes(word));
  if (!remaining.length) return { pages, metadataMatch: true };
  const matches = pages.filter(page => {
    const text = normal([page.label, page.header, ...page.items.map(item => item.text)].join(" "));
    return remaining.every(word => text.includes(word));
  });
  return matches.length ? { pages: matches, metadataMatch: false } : undefined;
}

const romanDigits: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
function roman(label: string) {
  if (!label || !/^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i.test(label)) return Infinity;
  const digits = [...label.toLowerCase()].map(letter => romanDigits[letter]);
  return digits.reduce((sum, n, i) => sum + (n < digits[i + 1] ? -n : n), 0);
}
function compareLabels(a: string, b: string) {
  return roman(a) - roman(b) || a.localeCompare(b, undefined, { numeric: true });
}
