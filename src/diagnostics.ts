import type { BoxKind } from "./ai/annotations";
import type { BoxOutcome, CoverSource, IdentifierClue, PageArea, Recovery } from "./ai/hybrid";
import type { PassageText } from "./ai/prompts";
import type { CoverSearch } from "./ai/book-covers";

const prefix = "commonplace.scan.v1.";
type Stage = "photo" | "extraction" | "manual" | "box_read" | "cloud" | "book_lookup" | "book_cover" | "page_save";
type Outcome = "started" | "succeeded" | "failed" | "skipped";
export type BoxReadStep = "decode" | "crop" | "model";
type Metadata = {
  area?: PageArea;
  attempt?: number;
  hasPassage?: boolean;
  hasHeader?: boolean;
  hasTitleHint?: boolean;
  hasAuthorHint?: boolean;
  sourceCount?: number;
  boxCounts?: Partial<Record<BoxKind, number>>;
  boxKind?: BoxKind;
  boxReadStep?: BoxReadStep;
  linkedNoteCount?: number;
  textLink?: boolean;
  recovery?: Recovery;
  noteBoxes?: BoxOutcome[];
  passageBoxes?: BoxOutcome[];
  passageTexts?: PassageText[];
  passageBox?: BoxOutcome;
  passageText?: PassageText;
  isbnClue?: IdentifierClue;
  volumeIdClue?: IdentifierClue;
  coverSources?: CoverSource[];
  coverSearch?: CoverSearch;
  coverSearchStatus?: number;
  coverSource?: CoverSource;
  imageWidth?: number;
  imageHeight?: number;
  reason?: "aborted" | "awaiting_page_selection" | "awaiting_model_activation" | "local_model_unavailable" | "unreadable_response" | "incomplete_response" | "matched" | "no_match" | "missing_sources" | "empty_response" | "request_error" | "unreadable_notes" | "incomplete_notes" | "no_candidates" | "placeholder" | "permission_denied" | "replacement_required";
};
type Entry = Metadata & { browserError?: string; status?: number; time: string; stage: Stage; outcome: Outcome; code?: string };
const recent = new Map<string, Entry[]>();

function scanKeys() {
  return [...new Set([...Object.keys(localStorage), ...recent.keys()])]
    .filter(key => key.startsWith(prefix)).sort();
}

export function startScan() {
  const key = prefix + Date.now() + "." + crypto.randomUUID();
  recent.set(key, []);
  if (recent.size > 20) recent.delete(recent.keys().next().value!);
  try {
    for (const old of scanKeys().slice(0, -20)) {
      localStorage.removeItem(old);
      recent.delete(old);
    }
  } catch { /* Keep session diagnostics when storage is unavailable. */ }
  record(key, "photo", "started");
  return key;
}

export function nextLookupAttempt(scan: string) {
  return 1 + (recent.get(scan)?.filter(event => event.stage === "book_lookup" && event.outcome === "started").length ?? 0);
}

export function record(key: string, stage: Stage, outcome: Outcome, error?: unknown, metadata: Metadata = {}) {
  const entries = recent.get(key);
  if (!entries) return;
  const raw = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const code = typeof raw === "string" && /^(ai|app|appCheck|auth)\/[a-z-]{1,64}$/.test(raw)
    ? raw : undefined;
  const data = error && typeof error === "object" && "customErrorData" in error ? error.customErrorData : undefined;
  const status = data && typeof data === "object" && "status" in data ? data.status : undefined;
  const browserError = error instanceof DOMException &&
    ["AbortError", "NotReadableError", "InvalidStateError", "QuotaExceededError", "OperationError",
      "NotSupportedError", "NetworkError", "UnknownError"].includes(error.name) ? error.name : undefined;
  entries.push({ time: new Date().toISOString(), stage, outcome, code, browserError, ...metadata,
    status: typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined });

  try {
    // Another tab may already have rotated this scan out.
    if (entries.length === 1 || localStorage.getItem(key) !== null) {
      localStorage.setItem(key, JSON.stringify(entries));
    }
  } catch { /* The current session remains downloadable. */ }
}

export function downloadLog() {
  let scans: Entry[][] = [];
  try {
    for (const key of scanKeys().slice(-20)) {
      const entries = recent.get(key) ?? JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(entries)) scans.push(entries);
    }
  } catch {
    scans = [...recent.values()];
  }
  const file = new Blob([JSON.stringify({ scans }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "commonplace-diagnostics.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
