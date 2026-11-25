import { getAuth, signInAnonymously } from "firebase/auth";
import { child, get, getDatabase, onDisconnect, onValue, ref, remove, serverTimestamp, set } from "firebase/database";
import { configureFirebase } from "./firebase";

const lifetime = 5 * 60_000;
const networkHelp = "Could not connect directly. Use the same Wi-Fi on both devices, check local network permissions, and try a fresh code.";
const authHelp = "Could not open pairing. Check your connection and the Firebase phone pairing setup.";

function captureUrl(invite: string) {
  const hosted = location.protocol === "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const url = new URL("/capture", import.meta.env.VITE_PHONE_CAPTURE_ORIGIN || (hosted ? location.origin : "https://commonplacebook.link"));
  if (url.protocol !== "https:") throw new Error("The phone capture address requires HTTPS.");
  url.hash = invite;
  return url.href;
}

// Gather all local candidates before publishing SDP; the room needs just one offer and answer.
async function description(peer: RTCPeerConnection, role: "offer" | "answer", signal: AbortSignal) {
  await peer.setLocalDescription(role === "offer" ? await peer.createOffer() : await peer.createAnswer());
  signal.throwIfAborted();
  if (peer.iceGatheringState !== "complete") await new Promise<void>((resolve, reject) => {
    const changed = () => {
      if (peer.iceGatheringState === "complete") {
        signal.removeEventListener("abort", aborted);
        peer.removeEventListener("icegatheringstatechange", changed);
        resolve();
      }
    };
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    peer.addEventListener("icegatheringstatechange", changed, { signal });
  });
  return peer.localDescription!.sdp;
}

interface Pairing {
  invite?: string; // Only the phone supplies an invitation.
  onInvite?: (url: string) => void;
  onClaim?: () => void;
  onOpen: (channel: RTCDataChannel) => void;
  onEnd: (message: string) => void;
}

export function pair(options: Pairing) {
  const controller = new AbortController();
  const { signal } = controller;
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let cleanupRoom = () => {};
  let unsubscribe = () => {};
  let timer: number;
  const deadline = (ms: number, message: string) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => end(message), ms);
  };
  function end(message = "Disconnected.") {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(timer);
    unsubscribe();
    cleanupRoom();
    channel?.close();
    peer?.close();
    window.removeEventListener("pagehide", leave);
    options.onEnd(message);
  }
  function leave() { end(); }
  function attach(data: RTCDataChannel) {
    channel = data;
    data.binaryType = "arraybuffer";
    data.onclose = () => end();
    data.onerror = () => end(networkHelp);
    const opened = () => {
      if (signal.aborted) return;
      clearTimeout(timer);
      unsubscribe();
      cleanupRoom();
      options.onOpen(data);
    };
    if (data.readyState === "open") opened();
    else data.addEventListener("open", opened, { once: true });
  }
  async function start() {
    const phone = options.invite !== undefined;
    if (phone && !/^[A-Za-z0-9_-]{1,128}\.[a-f0-9]{32}$/.test(options.invite!)) return end("Open a fresh QR code on your desktop, then scan it with your phone.");
    const url = import.meta.env.VITE_FIREBASE_DATABASE_URL;
    if (!url) return end("Phone pairing needs a Firebase Realtime Database URL. See the README setup steps.");
    const app = configureFirebase();
    const auth = getAuth(app);
    await auth.authStateReady();
    const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
    signal.throwIfAborted();
    const [owner, id] = options.invite?.split(".") ?? [user.uid, crypto.randomUUID().replaceAll("-", "")];
    const room = ref(getDatabase(app, url), `phoneRooms/${owner}/${id}`);
    const pc = peer = new RTCPeerConnection({ iceServers: [] });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") end(networkHelp);
    };
    if (phone) {
      try { await set(child(room, "phone"), user.uid); }
      catch { return end("This code is unavailable, expired, or already paired. Open a fresh code on the desktop."); }
      signal.throwIfAborted();
      pc.ondatachannel = event => attach(event.channel);
      const offer = (await get(child(room, "offer"))).val();
      await pc.setRemoteDescription({ type: "offer", sdp: offer });
      const answer = await description(pc, "answer", signal);
      signal.throwIfAborted();
      await set(child(room, "answer"), answer);
      return;
    }
    attach(pc.createDataChannel("page-photo"));
    const offer = await description(pc, "offer", signal);
    signal.throwIfAborted();
    await set(room, { desktop: user.uid, created: serverTimestamp(), offer });
    const disconnect = onDisconnect(room);
    let removed = false;
    cleanupRoom = () => {
      if (removed) return;
      removed = true;
      void remove(room).then(() => disconnect.cancel()).catch(() => {});
    };
    if (signal.aborted) return cleanupRoom();
    await disconnect.remove();
    signal.throwIfAborted();
    deadline(lifetime, "The QR code expired. Create a fresh code.");
    options.onInvite?.(captureUrl(owner + "." + id));
    let claimed = false;
    let answered = false;
    unsubscribe = onValue(room, snapshot => {
      if (snapshot.child("phone").exists() && !claimed) {
        claimed = true;
        options.onClaim?.();
        deadline(30_000, networkHelp);
      }
      const answer = snapshot.child("answer").val();
      if (answer && !answered) {
        answered = true;
        void pc.setRemoteDescription({ type: "answer", sdp: answer }).catch(() => end(networkHelp));
      }
    }, () => end(authHelp));
  }
  window.addEventListener("pagehide", leave);
  deadline(30_000, networkHelp);
  void start().catch(() => end(authHelp));
  return end;
}
