import type { Recovery } from "./library-operation";

export function LibraryRecovery({ state }: { state?: Recovery }) {
  if (!state) return null;
  return <>
    <p role="status">Waiting for Firebase to confirm. {state.checkAgain
      ? "Keep this tab open. You can check the saved library again."
      : "Checking the saved library…"}</p>
    {state.checkAgain && <div className="actions"><button onClick={state.checkAgain}>Check again</button></div>}
  </>;
}
