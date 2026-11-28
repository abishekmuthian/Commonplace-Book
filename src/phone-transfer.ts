export const maxPhotoBytes = 25 * 1024 * 1024;
const chunkBytes = 16 * 1024;

interface Incoming {
  size: number;
  type: "image/jpeg" | "image/png";
  bytes: number;
  chunks: ArrayBuffer[];
}

export function photoProblem(file: File) {
  if (!["image/jpeg", "image/png"].includes(file.type)) return "Choose a JPEG or PNG photo.";
  if (!file.size || file.size > maxPhotoBytes) return "Choose a photo up to 25 MiB.";
  return "";
}

async function validatePhoto(photo: Incoming) {
  const png = photo.type === "image/png";
  const signature = png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  const first = new Uint8Array(photo.chunks[0]);
  if (!signature.every((byte, index) => byte === first[index])) throw new Error("Unexpected format");
  const file = new File(photo.chunks, png ? "phone-page.png" : "phone-page.jpg", { type: photo.type });
  const bitmap = await createImageBitmap(file);
  bitmap.close();
  return file;
}

export function receivePhotos(channel: RTCDataChannel, desktopReady: () => boolean,
  onReceiving: (busy: boolean) => void, onPhoto: (file: File) => void, end: (message: string) => void) {
  let incoming: Incoming | undefined;
  let timeout: number;
  let active = true;
  const advertise = () => {
    if (active && channel.readyState === "open") channel.send(desktopReady() && !incoming ? "ready" : "busy");
  };
  function reset() {
    clearTimeout(timeout);
    incoming = undefined;
    onReceiving(false);
  }
  function touch() {
    clearTimeout(timeout);
    timeout = window.setTimeout(() => end("Photo transfer timed out. Pair again to retry."), 45_000);
  }
  async function read(data: unknown) {
    if (typeof data === "string") {
      if (incoming || data.length > 128) throw new Error();
      const { size, type } = JSON.parse(data);
      if (!Number.isSafeInteger(size) || size < 1 || size > maxPhotoBytes ||
        (type !== "image/jpeg" && type !== "image/png")) throw new Error();
      if (!desktopReady()) { channel.send("later"); return; }
      incoming = { size, type, bytes: 0, chunks: [] };
      onReceiving(true);
      touch();
      channel.send("start");
      return;
    }
    const photo = incoming;
    if (!photo || !(data instanceof ArrayBuffer) || data.byteLength === 0 ||
        data.byteLength !== Math.min(chunkBytes, photo.size - photo.bytes)) throw new Error();
    photo.chunks.push(data);
    photo.bytes += data.byteLength;
    touch();
    if (photo.bytes !== photo.size) return;
    let file: File;
    try { file = await validatePhoto(photo); }
    catch {
      if (active) { reset(); channel.send("invalid"); advertise(); }
      return;
    }
    if (!active || channel.readyState !== "open") return;
    reset();
    onPhoto(file);
    channel.send("received");
    // The scanner advertises readiness again when reading or page-area selection finishes.
  }
  channel.onmessage = event => { void read(event.data).catch(() => end("Incomplete photo. Pair again to retry.")); };
  advertise();
  return { advertise, close() { active = false; channel.onmessage = null; reset(); } };
}

export async function sendPhoto(channel: RTCDataChannel, file: File, signal: AbortSignal) {
  channel.bufferedAmountLowThreshold = 64 * 1024;
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    if (channel.bufferedAmount > 256 * 1024) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        channel.addEventListener("bufferedamountlow", () => {
          signal.removeEventListener("abort", abort);
          resolve();
        }, { once: true, signal });
      });
    }
    const chunk = await file.slice(offset, offset + chunkBytes).arrayBuffer();
    signal.throwIfAborted();
    channel.send(chunk);
  }
}
