import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import type { Region } from "./ai/prompts";

/*
 * The hybrid AI animation: the photo goes to the on-device model, the real handwriting is cut out
 * and stays on this device, and the printed passage travels to Cloud AI as text only when the person
 * sends it. Only transform and opacity animate (Web Animations API, compositor-friendly). Each move is
 * measured once with the FLIP technique: the item renders in its final place, and is animated from
 * where it came from. Decorative visuals are hidden from assistive technology.
 */

export type FlightResult = {
  notes: { text: string; region?: Region; crop?: ImageBitmap }[];
  passages: { id: string; region?: Region; needsReview: boolean }[];
  passage: string;
  header: string;
};
export type CloudState = "idle" | "sending" | "sent";

type Props = { previewUrl: string; width: number; height: number; result?: FlightResult; cloud: CloudState;
  retry: boolean; onSelectManually: () => void; onSend: () => void };

const EASE = "cubic-bezier(.2,.7,.2,1)";
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const live = new Set<Animation>();
function track(animation: Animation) {
  live.add(animation);
  animation.finished.catch(() => {}).finally(() => live.delete(animation));
  return animation;
}

function regionRect(photo: HTMLElement | null, region?: Region) {
  if (!photo) return;
  const r = photo.getBoundingClientRect();
  if (!region) return r;
  return new DOMRect(r.left + r.width * region.x, r.top + r.height * region.y, r.width * region.width, r.height * region.height);
}

/** Renders its children in place, then animates them from `from` (a rectangle on the photo) to here. */
function Flier({ from, delay = 0, duration = 900, tilt = -5, className, children }: {
  from: () => DOMRect | undefined; delay?: number; duration?: number; tilt?: number; className?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current, source = from();
    if (!el) return;
    if (reducedMotion() || !source) {
      track(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay, fill: "backwards" }));
      return;
    }
    const to = el.getBoundingClientRect();
    const s = source.width / Math.max(1, to.width);
    const dx = source.left - to.left, dy = source.top - to.top;
    const arc = Math.min(dy, 0) - 36;
    const animation = track(el.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: .9 },
      { transform: `translate(${dx}px, ${dy - 12}px) scale(${s * 1.03}) rotate(${tilt}deg)`, opacity: 1, offset: .25 },
      { transform: `translate(${dx / 2}px, ${arc}px) scale(${(s + 1) / 2}) rotate(${tilt / 2}deg)`, offset: .62 },
      { transform: "none", opacity: 1 },
    ], { duration, delay, easing: EASE, fill: "backwards" }));
    el.classList.add("flying");
    animation.finished.catch(() => {}).finally(() => el.classList.remove("flying"));
    return () => animation.cancel();
  }, []);
  return <div ref={ref} className={"flier " + (className ?? "")}>{children}</div>;
}

function Crop({ bitmap }: { bitmap: ImageBitmap }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    ref.current?.getContext("2d")?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return <canvas ref={ref} className="flight-crop" width={bitmap.width} height={bitmap.height} />;
}

function Fade({ delay = 0, children, className }: { delay?: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const motion = reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }];
    const animation = track(ref.current.animate(motion, { duration: 300, delay, easing: EASE, fill: "backwards" }));
    return () => animation.cancel();
  }, []);
  return <div ref={ref} className={className}>{children}</div>;
}

function useScan(scan: RefObject<HTMLDivElement | null>, photo: RefObject<HTMLDivElement | null>, active: boolean) {
  useEffect(() => {
    if (!active || !scan.current || !photo.current || reducedMotion()) return;
    const animation = scan.current.animate([
      { transform: "translateY(-100%)", opacity: 0 },
      { opacity: .55, offset: .15 },
      { opacity: .55, offset: .85 },
      { transform: `translateY(${photo.current.clientHeight}px)`, opacity: 0 },
    ], { duration: 1600, delay: 700, iterations: Infinity, easing: "ease-in-out" });
    return () => animation.cancel();
  }, [active]);
}


export function HybridFlight({ previewUrl, width, height, result, cloud, retry, onSelectManually, onSend }: Props) {
  const photo = useRef<HTMLDivElement>(null);
  const scan = useRef<HTMLDivElement>(null);
  useScan(scan, photo, !result);

  // A resize or rotation mid-flight would animate from stale positions, so jump to the end instead.
  useEffect(() => {
    const finish = () => live.forEach(animation => { try { animation.finish(); } catch { /* infinite or cancelled */ } });
    addEventListener("resize", finish);
    return () => removeEventListener("resize", finish);
  }, []);

  const eligible = result?.passages.filter(p => !p.needsReview);
  const origin = eligible?.length === 1 ? eligible[0].region : undefined;
  const at = (region?: Region) => () => regionRect(photo.current, region);
  const lift = 300, mark = 1300;
  const printedText = result?.passage && <>
    <b>Printed passage{cloud === "sending" ? " · sending as text" : cloud === "sent" ? " · sent as text" : ""}</b>
    <span className="flight-passage">{result.passage}</span>
  </>;

  return <div className="flight">
    <div className="flight-page">
      <div className="flight-photo" aria-hidden="true" ref={photo} style={{ aspectRatio: `${width} / ${height}`, ["--ar" as string]: width / height }}>
        <img src={previewUrl} alt="" width={width} height={height} decoding="async" />
        <div className="flight-scan" ref={scan} />
        {result?.notes.map(({ region: note, crop }, index) => note && crop && <Fade key={index} className="flight-hole">
          <div style={{ left: pct(note.x), top: pct(note.y), width: pct(note.width), height: pct(note.height) }} />
        </Fade>)}
        {result?.passages.map(p => p.region && <Mark key={p.id} region={p.region} delay={mark} />)}
      </div>
      {result && <button type="button" onClick={onSelectManually}>Select manually</button>}
    </div>

    <div className="flight-dests">
      <div className="flight-dest" aria-hidden="true">
        <div className="flight-head"><DeviceIcon /><div><strong>On this device</strong><small>Chrome's built-in model</small></div></div>
        <div className="flight-tray">
          <Flier from={at()} tilt={0} duration={800} className="flight-chip">
            <img src={previewUrl} alt="" className="flight-thumb" style={{ aspectRatio: `${width} / ${height}` }} />
            <span>{result ? "Page photo read" : "Reading page photo…"}</span>
          </Flier>
          {result?.notes.map(({ text, region, crop }, index) => crop && region
            ? <Flier key={index} from={at(region)} delay={lift} duration={1000} tilt={-6} className="flight-note">
                <Crop bitmap={crop} />
              </Flier>
            : <Fade key={index} delay={lift} className="flight-slip"><b>Handwritten note · read on device</b><span className="flight-text">{text}</span></Fade>)}
        </div>
      </div>

      <div className="flight-dest cloud" role="group" aria-label="Cloud AI">
        <div className="flight-head"><CloudIcon /><div><strong>Cloud AI</strong><small>Gemini, printed text only</small></div></div>
        <div className="flight-tray">
          {result?.passage ? <>
            {cloud === "idle" ? <div className="flight-slip">{printedText}</div>
              : <Flier from={at(origin)} tilt={4} duration={900} className="flight-slip">{printedText}</Flier>}
            {result.header && (cloud === "idle" ? <div className="flight-chip">Header · {result.header}</div>
              : <Flier from={at(origin)} delay={250} tilt={0} duration={700} className="flight-chip">Header · {result.header}</Flier>)}
            {cloud !== "sent" && <button type="button" disabled={cloud === "sending"} onClick={onSend}>
              {cloud === "sending" ? "Sending…" : retry ? "Retry Cloud AI" : "Send to Cloud AI"}
            </button>}
          </> : result && <span>No printed passage to send.</span>}
        </div>
      </div>
    </div>
  </div>;
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

function Mark({ region, delay }: { region: Region; delay: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const frames = reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }];
    const animation = track(ref.current.animate(frames, { duration: reducedMotion() ? 300 : 520, delay, easing: "ease-out", fill: "backwards" }));
    return () => animation.cancel();
  }, []);
  return <div ref={ref} className="flight-mark" style={{ left: pct(region.x), top: pct(region.y), width: pct(region.width), height: pct(region.height) }} />;
}

function DeviceIcon() {
  return <svg aria-hidden="true" viewBox="0 0 52 40" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 6.5 C 20 5.8, 33 6.3, 43.2 6.1 C 43.6 14, 43.4 21, 43.5 28.3 C 32 28.6, 20 28.2, 8.8 28.4 C 8.6 21, 9.1 13, 9 6.5 Z" />
    <path d="M2.5 33.5 C 18 33.1, 34 33.8, 49.5 33.2 L 46 29.2 M 2.5 33.5 L 6.4 29.1" />
  </svg>;
}

function CloudIcon() {
  return <svg aria-hidden="true" viewBox="0 0 52 40" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M13 31.5 C 5.5 31.8, 3.2 23.5, 9.6 20.6 C 9 12.5, 18.5 9.4, 23 14.6 C 26.5 6.8, 39.4 8, 39.6 17.8 C 47.6 17.6, 49.4 30.8, 40.4 31.3 C 31 31.7, 22 31.2, 13 31.5 Z" />
  </svg>;
}
