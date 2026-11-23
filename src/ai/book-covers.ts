/*
 * Finds a verified Google Books volume for a matched edition with the project's Books API key, so the
 * cover doesn't depend on Gemini returning a volume ID. Only the edition's ISBN, title and author are
 * sent, never anything from the reader's page.
 */

export type CoverSearch = "matched_title_isbn" | "matched_title" | "matched_isbn" | "no_match" | "request_error" | "not_configured";

type Volume = {
  id?: string;
  volumeInfo?: {
    title?: string; authors?: string[];
    industryIdentifiers?: { type?: string; identifier?: string }[];
    imageLinks?: { thumbnail?: string };
  };
};

/** The main title (before any subtitle) in lower case without punctuation. */
const normal = (text: string) => text.normalize("NFKC").toLowerCase().split(":")[0].replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const bare = (text: string) => normal(text).replace(/^(the|a|an) /, "");
const surname = (name: string) => normal(name).split(" ").pop() ?? "";

/** The volume's own thumbnail over https, without the page-curl effect. */
function thumbnail(volume: Volume) {
  const url = volume.volumeInfo?.imageLinks?.thumbnail;
  if (!url || !/^https?:\/\/books\.google\.com\/books\/content\?/i.test(url)) return;
  return url.replace(/^http:/i, "https:").replace(/&edge=curl/, "");
}

async function search(query: string, key: string): Promise<{ items: Volume[]; status?: number }> {
  const fields = "items(id,volumeInfo(title,authors,industryIdentifiers,imageLinks/thumbnail))";
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5&printType=books&fields=${fields}&key=${encodeURIComponent(key)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Object.assign(new Error("Books API request failed"), { status: response.status });
  const data = await response.json();
  return { items: Array.isArray(data?.items) ? data.items : [] };
}

const hasIsbn = (volume: Volume, isbn: string) => !!isbn &&
  !!volume.volumeInfo?.industryIdentifiers?.some(id => id.identifier?.replace(/[-\s]/g, "") === isbn);

/**
 * One title-and-author query usually finds the book. Among its results, the edition carrying the
 * lookup's ISBN wins, then an exact main title. A separate ISBN query runs only when the title finds nothing.
 */
export async function searchGoogleBooks(isbn: string, title: string, author: string):
  Promise<{ outcome: CoverSearch; status?: number; id?: string; url?: string }> {
  const key = import.meta.env.VITE_GOOGLE_BOOKS_API_KEY;
  if (!key) return { outcome: "not_configured" };
  const found = (outcome: CoverSearch, volume: Volume) => ({ outcome, id: volume.id, url: thumbnail(volume) });
  try {
    const wanted = normal(title);
    if (wanted) {
      const writer = author ? surname(author.split(/,| and |&/)[0]) : "";
      const { items } = await search(`intitle:"${title.split(":")[0].trim()}"` + (writer ? ` inauthor:"${writer}"` : ""), key);
      const candidates = items.filter(v => thumbnail(v) &&
        (!writer || (v.volumeInfo?.authors ?? []).some(name => surname(name) === writer)));
      const edition = candidates.find(v => hasIsbn(v, isbn));
      if (edition) return found("matched_title_isbn", edition);
      // Prefer the exact main title; allow a missing leading article only when nothing matches exactly.
      const volume = candidates.find(v => normal(v.volumeInfo?.title ?? "") === wanted) ??
        candidates.find(v => bare(v.volumeInfo?.title ?? "") === bare(title));
      if (volume) return found("matched_title", volume);
    }
    if (isbn) {
      const { items } = await search("isbn:" + isbn, key);
      const volume = items.find(v => thumbnail(v) && hasIsbn(v, isbn));
      if (volume) return found("matched_isbn", volume);
    }
    return { outcome: "no_match" };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : undefined;
    return { outcome: "request_error", status };
  }
}
