import { getAuth } from "firebase/auth";
import { onValue, ref } from "firebase/database";
import { record, type LibraryStage, type LibraryStep, type LibraryReason, type Outcome } from "./diagnostics";
import { configureFirebase, libraryAppCheckToken } from "./firebase";
import { readerDatabase } from "./firebase-session";

const deadline = 15_000;
export type Recovery = { checkAgain?: () => void };
type Verify = (signal: AbortSignal) => Promise<boolean>;

// Bound token acquisition and SDK reads as well as the HTTP request itself.
function bounded<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}

export async function serverValue(uid: string, path: string, signal: AbortSignal, shallow = false) {
  const user = getAuth(configureFirebase()).currentUser;
  if (user?.uid !== uid) throw new Error("Reader changed");
  const [auth, appCheck] = await Promise.all([user.getIdToken(), libraryAppCheckToken()]);
  signal.throwIfAborted();
  const url = new URL(import.meta.env.VITE_FIREBASE_DATABASE_URL);
  url.pathname = "/libraries/" + [uid, ...path.split("/")].map(encodeURIComponent).join("/") + ".json";
  // Use the same ID-token and App Check parameters as the database SDK REST client.
  url.searchParams.set("auth", auth);
  url.searchParams.set("ac", appCheck.token);
  if (shallow) url.searchParams.set("shallow", "true");
  const response = await fetch(url, { signal, cache: "no-store", referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("Verification unavailable");
  return response.json();
}

export function denied(error: unknown) {
  return error instanceof Error && /\bpermission[ _]denied\b/i.test(
    error.message + " " + ("code" in error ? error.code : ""));
}

export class LibraryOperation {
  private start = performance.now();
  private step?: LibraryStep;
  private connected?: boolean;
  private verified = false;
  constructor(private trace: string, private stage: LibraryStage, private recovery: (state?: Recovery) => void) {}

  private log(outcome: Outcome, reason?: LibraryReason, error?: unknown) {
    record(this.trace, this.stage, outcome, error, { step: this.step, elapsedMs: Math.round(performance.now() - this.start),
      connected: this.connected, reason });
  }

  async run<T>(action: () => Promise<T>) {
    let stop: (() => void) | undefined;
    try {
      this.log("started");
      stop = onValue(ref(readerDatabase(), ".info/connected"), snap => { this.connected = snap.val() === true; });
      const result = await action();
      if (result) this.log("skipped", this.stage === "page_save" ? "replacement_required" : "revision_changed");
      else this.log("succeeded", this.verified ? "verified" : "acknowledged");
      return result;
    } catch (error) {
      this.log("failed", error instanceof DOMException && error.name === "TimeoutError" ? "timeout"
        : denied(error) ? "permission_denied" : "request_error", error);
      throw error;
    } finally {
      stop?.();
      this.recovery();
    }
  }

  read<T>(step: "auth" | "books" | "versions", request: Promise<T>) {
    this.step = step;
    this.log("pending");
    return bounded(request, AbortSignal.timeout(deadline));
  }

  async write<T>(request: Promise<T>, verify: Verify): Promise<T | undefined> {
    this.step = "write";
    this.log("pending");
    const finished = new AbortController();
    let confirm!: () => void;
    const checked = new Promise<undefined>(resolve => { confirm = () => resolve(undefined); });
    const check = async () => {
      this.step = "verify";
      this.log("pending");
      this.recovery({});
      const signal = AbortSignal.any([finished.signal, AbortSignal.timeout(deadline)]);
      try {
        if (await bounded(verify(signal), signal)) {
          if (!finished.signal.aborted) { this.verified = true; confirm(); }
          return;
        }
      } catch { /* An unavailable server read leaves the original write pending. */ }
      if (!finished.signal.aborted) {
        this.log("pending", "unconfirmed");
        this.recovery({ checkAgain: check });
      }
    };
    const timer = setTimeout(check, deadline);
    try {
      return await Promise.race([request, checked]);
    } finally {
      clearTimeout(timer);
      finished.abort();
      this.recovery();
    }
  }
}
