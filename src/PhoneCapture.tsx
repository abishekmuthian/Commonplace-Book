import { useCallback, useEffect, useRef, useState } from "react";
import { CameraPreview } from "./CameraPreview";
import { pair } from "./phone-pairing";
import { photoProblem, sendPhoto } from "./phone-transfer";

export default function PhoneCapture() {
  const [invite, setInvite] = useState(() => location.hash.slice(1));
  useEffect(() => {
    // A QR scanner can reopen the previous capture tab with only a new fragment.
    const readInvite = () => {
      if (location.hash) setInvite(location.hash.slice(1));
      history.replaceState(null, "", location.pathname);
    };
    readInvite();
    window.addEventListener("hashchange", readInvite);
    return () => window.removeEventListener("hashchange", readInvite);
  }, []);
  return <CaptureSession key={invite} invite={invite} />;
}

function CaptureSession({ invite }: { invite: string }) {
  const [status, setStatus] = useState("Connecting to desktop…");
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [ready, setReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [camera, setCamera] = useState(false);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const channel = useRef<RTCDataChannel>(undefined);
  const pending = useRef<File>(undefined);
  const disconnect = useRef<(message?: string) => void>(undefined);
  const cameraFailed = useCallback((message: string) => { setCamera(false); setError(message); }, []);
  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    const controller = new AbortController();
    const end = pair({ invite,
      onOpen(data) {
        channel.current = data;
        setConnected(true);
        setStatus("Desktop connected.");
        data.onmessage = ({ data: message }) => {
          if (message === "ready" || message === "busy") { setReady(message === "ready"); return; }
          if (message === "start" && pending.current) {
            void sendPhoto(data, pending.current, controller.signal).catch(() => end("Photo transfer interrupted. Scan a fresh code."));
            return;
          }
          if (message === "received") { setFile(undefined); setStatus("Desktop received your photo."); }
          else if (message === "later") setStatus("Desktop is busy. Try again when ready.");
          else if (message === "invalid") {
            setStatus("Desktop connected.");
            setError("This photo could not be read. Take another or choose a JPEG or PNG.");
          }
          else return;
          pending.current = undefined;
          setSending(false);
        };
      },
      onEnd(message) {
        controller.abort();
        channel.current = undefined;
        pending.current = undefined;
        setConnected(false); setReady(false); setSending(false); setCamera(false); setFile(undefined);
        setStatus(message);
      },
    });
    disconnect.current = end;
    return () => end();
  }, [invite]);
  function choose(photo?: File) {
    if (!photo) return;
    setCamera(false);
    const problem = photoProblem(photo);
    setError(problem);
    if (!problem) setFile(photo);
  }
  function send() {
    const data = channel.current;
    if (!file || !ready || pending.current || data?.readyState !== "open") return;
    pending.current = file;
    setReady(false); setSending(true); setError(""); setStatus("Sending photo…");
    try { data.send(JSON.stringify({ size: file.size, type: file.type })); }
    catch { disconnect.current?.("Photo transfer interrupted. Scan a fresh code."); }
  }
  return <main>
    <header><img src="/logo-with-name.svg" alt="Commonplace Book" width="250" height="104" /></header>
    <h1>Send a <span>page photo</span></h1>
    <section aria-label="Phone camera">
      <p role="status">{status}</p>
      {connected && <>
        {preview && <img className="phone-photo" src={preview} alt="Page photo to send" />}
        <div className="capture-controls">
          <button disabled={sending} onClick={() => { setError(""); setCamera(!camera); }}>{camera ? "Cancel camera" : file ? "Retake" : "Take photo"}</button>
          <label>Choose photo <input type="file" accept="image/jpeg,image/png" disabled={sending}
            onChange={event => { choose(event.target.files?.[0]); event.target.value = ""; }} /></label>
        </div>
        {camera && <CameraPreview onCapture={choose} onError={cameraFailed} />}
        {file && !camera && <><p>Sending replaces the current page on your desktop.</p>
          <button disabled={sending || !ready} onClick={send}>Send to desktop</button></>}
        {!ready && !sending && <p>Waiting for the desktop to be ready.</p>}
        <p><button onClick={() => disconnect.current?.()}>Disconnect</button></p>
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  </main>;
}
