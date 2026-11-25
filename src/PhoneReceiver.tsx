import { useEffect, useLayoutEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { pair } from "./phone-pairing";
import { receivePhotos } from "./phone-transfer";

interface Props {
  ready: boolean;
  onReceiving: (busy: boolean) => void;
  onPhoto: (file: File) => void;
  onClose: () => void;
}

export function PhoneReceiver(props: Props) {
  const current = useRef(props);
  const receiver = useRef<ReturnType<typeof receivePhotos>>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState("");
  const [qr, setQr] = useState("");
  const [status, setStatus] = useState("");
  const [ended, setEnded] = useState(false);
  useLayoutEffect(() => { current.current = props; receiver.current?.advertise(); }, [props.ready, props.onPhoto]);
  useEffect(() => {
    if (!url) { setQr(""); return; }
    let alive = true;
    const color = getComputedStyle(document.documentElement);
    void QRCode.toDataURL(url, { width: 260, margin: 4, color: {
      dark: color.getPropertyValue("--ink").trim(), light: color.getPropertyValue("--paper").trim(),
    } }).then(image => { if (alive) setQr(image); });
    return () => { alive = false; };
  }, [url]);
  useEffect(() => {
    setEnded(false);
    setStatus("Preparing QR code…");
    const end = pair({
      onInvite(link) { setUrl(link); setStatus("Connect your phone to the same Wi-Fi and scan this code."); },
      onClaim() { setUrl(""); setStatus("Connecting to phone…"); },
      onOpen(channel) {
        setStatus("Phone connected. Take or choose a photo on your phone.");
        receiver.current = receivePhotos(channel, () => current.current.ready,
          busy => current.current.onReceiving(busy), file => current.current.onPhoto(file), end);
      },
      onEnd(message) {
        receiver.current?.close();
        receiver.current = undefined;
        setUrl("");
        setStatus(message);
        setEnded(true);
      },
    });
    return () => end();
  }, [attempt]);
  return <div className="phone-pairing">
    {url && qr && <img src={qr} width="260" height="260" alt="Scan to pair your phone camera" />}
    <p role="status">{status}</p>
    <div className="capture-controls">{ended && <button onClick={() => setAttempt(n => n + 1)}>Create fresh code</button>}
      <button onClick={props.onClose}>{ended ? "Close pairing" : "Disconnect"}</button></div>
  </div>;
}
