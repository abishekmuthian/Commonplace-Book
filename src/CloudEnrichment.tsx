import { useEffect, useState } from "react";
import { FirebaseError } from "firebase/app";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { configureFirebase } from "./firebase";

import { enrichPassage } from "./ai/hybrid";
import type { CloudState } from "./HybridFlight";

function accountError(error: unknown) {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case "auth/popup-closed-by-user":
      case "auth/cancelled-popup-request":
        return "Sign-in cancelled.";
      case "auth/popup-blocked":
        return "Allow popups for this site and try again.";
      case "auth/unauthorized-domain":
        return "Add this hostname to the Firebase Authentication authorized domains.";
      case "auth/operation-not-allowed":
        return "Enable Google as a sign-in provider in Firebase Authentication.";
    }
  }
  return error instanceof Error ? error.message : "Account access failed. Please try again.";
}

export function CloudEnrichment({ passage, header, onCloud }: { passage: string; header: string; onCloud?: (state: CloudState) => void }) {
  const [printedPassage, setPrintedPassage] = useState(passage);
  const [printedHeader, setPrintedHeader] = useState(header);
  const [result, setResult] = useState<Awaited<ReturnType<typeof enrichPassage>>>();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    try {
      return onAuthStateChanged(getAuth(configureFirebase()), account => {
        setUser(account);
        setReady(true);
      }, error => setMessage(accountError(error)));
    } catch (error) {
      setMessage(accountError(error));
    }
  }, []);

  async function changeAccount() {
    setMessage("");
    setBusy(true);
    try {
      const auth = getAuth(configureFirebase());
      if (user) await signOut(auth);
      else await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (error) {
      setMessage(accountError(error));
    } finally {
      setBusy(false);
    }
  }

  async function enrich() {
    setBusy(true);
    setMessage("");
    setResult(undefined);
    onCloud?.("sending");
    try {
      setResult(await enrichPassage(printedPassage, printedHeader));
      onCloud?.("sent");
    } catch (error) {
      onCloud?.("idle");
      setMessage(accountError(error));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Cloud AI">
    <p>Review the printed text below and remove any handwriting before sending.</p>
    <label>Printed passage<textarea value={printedPassage} disabled={busy} onChange={e => setPrintedPassage(e.target.value)} /></label>
    <label>Running header<input value={printedHeader} disabled={busy} onChange={e => setPrintedHeader(e.target.value)} /></label>
    <div className="account">
    {user && <span>{user.displayName || user.email || "Google account"}</span>}
    <button disabled={!ready || busy} onClick={() => void changeAccount()}>
      {user ? "Sign out" : "Sign in with Google"}
    </button>
    {user && <button disabled={busy || !printedPassage.trim()} onClick={() => void enrich()}>Send printed text</button>}
    {message && <small role="status">{message}</small>}
    </div>
    {result && <div><h3>Passage notes</h3><p>{result.text}</p><p className="source">Inference source · {result.source ?? "Unreported by SDK"}</p></div>}
  </section>;
}
