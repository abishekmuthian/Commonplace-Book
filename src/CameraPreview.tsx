import { useEffect, useRef, useState } from "react";

interface Props {
  onCapture: (file: File) => void;
  onError: (message: string) => void;
}

export function CameraPreview({ onCapture, onError }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    const preview = video.current!;
    let closed = false;
    let stream: MediaStream | undefined;
    function stop() {
      closed = true;
      stream?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
    }
    function interrupted() {
      if (!closed) onError("The camera was interrupted. Open it again or choose a photo.");
      stop();
    }
    async function open() {
      if (!navigator.mediaDevices?.getUserMedia) {
        onError("Camera access is unavailable here. Use HTTPS or localhost, or choose a photo.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (closed) {
          stop();
          return;
        }
        stream.getVideoTracks()[0].addEventListener("ended", interrupted);
        preview.srcObject = stream;
        await preview.play();
      } catch (error) {
        if (closed) return;
        stop();
        onError(error instanceof DOMException && error.name === "NotAllowedError"
          ? "Camera access was denied. Allow camera access in Chrome or choose a photo."
          : "Could not open the camera. Check that it is connected and available, or choose a photo.");
      }
    }
    void open();
    window.addEventListener("pagehide", interrupted);
    return () => {
      window.removeEventListener("pagehide", interrupted);
      stream?.getVideoTracks()[0]?.removeEventListener("ended", interrupted);
      stop();
    };
  }, [onError]);

  async function capture() {
    const preview = video.current;
    if (!preview || capturing || preview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    setCapturing(true);
    try {
      const frame = document.createElement("canvas");
      frame.width = preview.videoWidth;
      frame.height = preview.videoHeight;
      const context = frame.getContext("2d");
      if (!context) throw new Error();
      context.drawImage(preview, 0, 0);
      const jpeg = await new Promise<Blob | null>(resolve => frame.toBlob(resolve, "image/jpeg", 0.95));
      // A file selection or cancellation can close the preview during encoding.
      if (!preview.isConnected || !preview.srcObject) return;
      if (!jpeg) throw new Error();
      onCapture(new File([jpeg], "camera-page.jpg", { type: jpeg.type }));
    } catch {
      if (preview.isConnected) onError("Could not capture this frame. Open the camera again or choose a photo.");
    }
  }

  return <div className="camera-preview">
    <video ref={video} muted playsInline aria-label="Live camera preview" onLoadedData={() => setReady(true)} />
    {!ready && <p role="status">Opening camera…</p>}
    <button disabled={!ready || capturing} onClick={capture}>Use photo</button>
  </div>;
}
