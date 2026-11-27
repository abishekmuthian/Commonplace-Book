import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { boxKinds, countBoxes, matchPassages, kindLabels, type BoxKind, type PageBox } from "./ai/annotations";
import { center, corners, moveBox, pointDistance, resizeBox, rotateBox, turn, vertices, type BoxRegion, type Corner } from "./ai/box-geometry";
import { decodePage, encodeBoxCrop, readBox, type PageArea } from "./ai/hybrid";
import { ExtractionResponseError, type Region, type PageArrow } from "./ai/prompts";
import { SavePage } from "./SavePage";
import type { Books, Edition } from "./library";
import { BookDetails } from "./BookDetails";
import { CloudEnrichment } from "./CloudEnrichment";
import { record, type BoxReadStep } from "./diagnostics";

/*
 * Manual selection: the reader draws, moves, resizes and rotates boxes on the page photo with a mouse, touch, pen
 * or keyboard. Each box is cut from the full-resolution photo and read on this device. Only printed
 * passages the reader ticks and confirms are sent to Cloud AI, as text. Nothing here animates.
 */

type Props = {
  scan: string; file: File; area?: PageArea; photoUrl: string;
  arrows: PageArrow[]; width: number; height: number;
  boxes: PageBox[]; header: string; pageNumber: string; setPageNumber: (label: string) => void; books: Books;
};
type Drag = {
  mode: "draw" | "move" | "resize" | "rotate"; id?: string; corner?: Corner; pointerId: number;
  rect: DOMRect; start: { x: number; y: number }; origin?: BoxRegion; region?: BoxRegion; bearing?: number; rotation?: number;
};

const groups = [
  { name: "Printed passages", kinds: ["passage"] },
  { name: "Notes", kinds: ["note"] },
  { name: "Page markers", kinds: ["sticky", "tab"] },
] as const;
// The smallest box worth reading, matching the limits for the model's own boxes (parseRegion).
const MIN_W = .03, MIN_H = .015, STEP = .01;
const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const usable = (r: Region) => r.width >= MIN_W && r.height >= MIN_H;
const same = (a: BoxRegion, b: BoxRegion) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y),
  Math.abs(a.width - b.width), Math.abs(a.height - b.height), Math.abs((a.angle ?? 0) - (b.angle ?? 0))) < 1e-8;
const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

function span(a: { x: number; y: number }, b: { x: number; y: number }): Region {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

// Place one upright touch target near a corner, inside the photo and clear of resize targets.
function touchHandle(r: BoxRegion, size: { width: number; height: number }) {
  const points = vertices(r, size);
  let best = { x: 0, y: 0 }, bestScore = -Infinity;
  for (const p of points) {
    for (const [dx, dy] of [[0, -54], [54, 0], [0, 54], [-54, 0], [54, -54], [-54, 54]]) {
      const x = clamp(p.x + dx, 22, size.width - 22), y = clamp(p.y + dy, 22, size.height - 22);
      const clearance = Math.min(...points.map(q => Math.max(Math.abs(x - q.x), Math.abs(y - q.y))));
      const outside = pointDistance(r, { x: x / size.width, y: y / size.height }, size) > 0;
      const score = Math.min(54, clearance) + (outside ? 4 : 0) - Math.hypot(x - p.x, y - p.y) / 100;
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  return { left: best.x, top: best.y };
}

export function ManualSelection(props: Props) {
  const [boxes, setBoxes] = useState(props.boxes);
  const [selectedId, setSelectedId] = useState<string>();
  const [nextKind, setNextKind] = useState<BoxKind>("passage");
  const [included, setIncluded] = useState(() => new Set<string>());
  const [draft, setDraft] = useState<Region>();
  const [header, setHeader] = useState(props.header);
  const [edition, setEdition] = useState<Edition>();
  const [confirmed, setConfirmed] = useState<{ passage: string; header: string }>();
  const surface = useRef<HTMLDivElement>(null);
  const [photoSize, setPhotoSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setPhotoSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(surface.current!);
    return () => observer.disconnect();
  }, []);
  const drag = useRef<Drag>(undefined);
  const frame = useRef(0);
  const bitmap = useRef<Promise<ImageBitmap>>(undefined);
  const reads = useRef(new Map<string, AbortController>());
  const timers = useRef(new Map<string, number>());
  const editor = useRef<HTMLSelectElement>(null);

  function getPage() {
    if (bitmap.current) return bitmap.current;
    const page = decodePage(props.file, props.area);
    bitmap.current = page;
    page.catch(() => {
      if (bitmap.current === page) bitmap.current = undefined;
    });
    return page;
  }

  useEffect(() => {
    record(props.scan, "manual", "started", undefined, { boxCounts: countBoxes(props.boxes) });
    const active = reads.current, pending = timers.current;
    return () => {
      cancelAnimationFrame(frame.current);
      active.forEach(controller => controller.abort());
      pending.forEach(timer => clearTimeout(timer));
      void bitmap.current?.then(b => b.close(), () => {});
      bitmap.current = undefined;
    };
  }, []);

  const ordered = [...boxes].sort((a, b) => a.region.y - b.region.y || a.region.x - b.region.x);
  const number = (id: string) => ordered.findIndex(b => b.id === id) + 1;
  const selected = boxes.find(b => b.id === selectedId);
  const reading = boxes.filter(b => b.status === "reading").length;
  const passages = ordered.filter(b => b.kind === "passage");
  const links = matchPassages(ordered.filter(b => b.kind !== "passage"), passages, props.arrows, props.width, props.height);
  function linkedPassageId(box: PageBox) {
    return box.linkedPassage === undefined ? links.get(box.id) : box.linkedPassage ?? undefined;
  }
  function linkLabel(box: PageBox) {
    const target = linkedPassageId(box);
    return target ? `Passage ${number(target)}` : "Unlinked";
  }
  const chosen = passages.filter(b => included.has(b.id));
  const passage = chosen.filter(b => b.status === "ready").map(b => b.text.trim()).filter(Boolean).join("\n\n");
  const waiting = chosen.some(b => b.status === "reading");

  function patch(id: string, change: Partial<PageBox>) {
    setBoxes(list => list.map(b => b.id === id ? { ...b, ...change } : b));
  }
  function include(id: string, on: boolean) {
    setIncluded(set => {
      const next = new Set(set);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  }

  async function read(id: string, region: BoxRegion, kind: BoxKind) {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    reads.current.get(id)?.abort();
    const controller = new AbortController();
    reads.current.set(id, controller);
    patch(id, { status: "reading" });
    setConfirmed(undefined);
    record(props.scan, "box_read", "started", undefined, { boxKind: kind });
    let boxReadStep: BoxReadStep = "decode";
    try {
      const page = await getPage();
      controller.signal.throwIfAborted();
      boxReadStep = "crop";
      const crop = encodeBoxCrop(page, region);
      boxReadStep = "model";
      const text = await readBox(crop, kind, controller.signal);
      record(props.scan, "box_read", "succeeded", undefined, { boxKind: kind });
      patch(id, { text, status: "ready" });
    } catch (error) {
      const aborted = controller.signal.aborted;
      record(props.scan, "box_read", "failed", error, {
        boxKind: kind, boxReadStep, reason: aborted ? "aborted" : error instanceof ExtractionResponseError ? error.reason : "request_error",
      });
      // A newer read or a removal replaced this one.
      if (!aborted) patch(id, { status: "failed" });
    } finally {
      if (reads.current.get(id) === controller) reads.current.delete(id);
    }
  }
  /** Keyboard nudges arrive in bursts, so read once they settle. */
  function readSoon(id: string, region: BoxRegion, kind: BoxKind) {
    setConfirmed(undefined);
    clearTimeout(timers.current.get(id));
    reads.current.get(id)?.abort();
    patch(id, { status: "reading" });
    timers.current.set(id, window.setTimeout(() => void read(id, region, kind), 700));
  }

  function addBox(region: BoxRegion, kind: BoxKind, now: boolean) {
    const box: PageBox = { id: crypto.randomUUID(), kind, region, text: "", status: "ready", drawn: true };
    setBoxes(list => [...list, box]);
    setSelectedId(box.id);
    if (kind === "passage") include(box.id, true);
    if (now) void read(box.id, region, kind); else readSoon(box.id, region, kind);
    return box;
  }
  function remove(id: string) {
    reads.current.get(id)?.abort();
    clearTimeout(timers.current.get(id));
    include(id, false);
    setBoxes(list => list.filter(b => b.id !== id).map(b => b.linkedPassage === id ? { ...b, linkedPassage: null } : b));
    setSelectedId(undefined);
    setConfirmed(undefined);
  }
  function changeKind(box: PageBox, kind: BoxKind) {
    setBoxes(list => list.map(b => {
      if (b.id === box.id) return { ...b, kind, linkedPassage: undefined };
      return b.linkedPassage === box.id ? { ...b, linkedPassage: null } : b;
    }));
    include(box.id, kind === "passage");
    void read(box.id, box.region, kind);
  }

  // Pointer Events give mouse, touch and pen one code path. The photo rectangle is measured once per drag.
  function point(event: PointerEvent, rect: DOMRect) {
    return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const target = event.target as HTMLElement;
    const corner = target.closest<HTMLElement>("[data-corner]")?.dataset.corner as Corner | undefined;
    const rotate = target.closest("[data-rotate]");
    const id = target.closest<HTMLElement>("[data-box]")?.dataset.box;
    const box = boxes.find(b => b.id === id);
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = point(event, rect);
    drag.current = box
      ? { mode: rotate ? "rotate" : corner ? "resize" : "move", id: box.id, corner, pointerId: event.pointerId, rect, start, origin: box.region }
      : { mode: "draw", pointerId: event.pointerId, rect, start };
    if (rotate) event.currentTarget.dataset.rotating = "";
    if (box) setSelectedId(box.id);
    else event.preventDefault();
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    const p = point(event, d.rect);
    if (d.mode === "draw") d.region = span(d.start, p);
    else if (d.origin) {
      const dx = p.x - d.start.x, dy = p.y - d.start.y;
      if (d.mode === "rotate") {
        const c = center(d.origin, d.rect);
        const bearing = (x: number, y: number) => Math.atan2(y - c.y, x - c.x) * 180 / Math.PI;
        const previous = d.bearing ?? bearing(d.start.x * d.rect.width, d.start.y * d.rect.height);
        d.bearing = bearing(event.clientX - d.rect.left, event.clientY - d.rect.top);
        d.rotation = (d.rotation ?? 0) + ((d.bearing - previous + 540) % 360 - 180);
        d.region = rotateBox(d.origin, d.rotation, d.rect);
      } else if (d.corner) {
        d.region = resizeBox(d.origin, d.corner, dx * d.rect.width, dy * d.rect.height, d.rect);
      } else {
        d.region = moveBox(d.origin, dx, dy, d.rect);
      }
    }
    // Coalesce pointer moves into one render per frame.
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const live = drag.current;
      if (!live?.region) return;
      if (live.mode === "draw") setDraft(live.region);
      else if (live.id) patch(live.id, { region: live.region });
    });
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    drag.current = undefined;
    delete event.currentTarget.dataset.rotating;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    setDraft(undefined);
    if (d.mode === "draw") {
      if (!cancelled && d.region && usable(d.region)) addBox(d.region, nextKind, true);
      else if (!cancelled) setSelectedId(undefined);
      return;
    }
    const box = boxes.find(b => b.id === d.id);
    if (!box || !d.origin) return;
    if (cancelled || !d.region || !usable(d.region) || same(d.region, d.origin)) {
      patch(box.id, { region: d.origin });
      return;
    }
    patch(box.id, { region: d.region });
    void read(box.id, d.region, box.kind);
  }
  function onBoxKey(event: KeyboardEvent, box: PageBox) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove(box.id);
      return;
    }
    if (drag.current) return;
    const r = box.region;
    let region: BoxRegion;
    if (event.key === "[" || event.key === "]") {
      region = rotateBox(r, event.key === "[" ? -1 : 1, props);
    } else {
      const delta = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[event.key];
      if (!delta) return;
      if (event.shiftKey) {
        const dx = Math.max(MIN_W - r.width, delta[0]) * props.width;
        const dy = Math.max(MIN_H - r.height, delta[1]) * props.height;
        const shift = turn({ x: dx, y: dy }, r.angle ?? 0);
        region = resizeBox(r, "se", shift.x, shift.y, props);
      } else region = moveBox(r, delta[0], delta[1], props);
    }
    event.preventDefault();
    if (same(r, region)) return;
    patch(box.id, { region });
    readSoon(box.id, region, box.kind);
  }

  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      const d = drag.current;
      if (event.key !== "Escape" || !d) return;
      drag.current = undefined;
      if (surface.current) delete surface.current.dataset.rotating;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      setDraft(undefined);
      if (d.id && d.origin) patch(d.id, { region: d.origin });
    };
    addEventListener("keydown", escape);
    return () => removeEventListener("keydown", escape);
  }, []);

  const status = (b: PageBox) => b.status === "reading" ? "Reading on this device…" : b.status === "failed" ? "Couldn't read this box." : "";

  const savedPassages = new Set(passages.filter(b => b.status === "ready" && b.text.trim()).map(b => b.id));
  const items = ordered.flatMap(box => {
    if (box.status !== "ready") return [];
    const passageId = linkedPassageId(box);
    const linkedMarker = (box.kind === "sticky" || box.kind === "tab") && passageId && savedPassages.has(passageId);
    const text = box.text.trim() ? box.text : "";
    if (!text && !linkedMarker) return [];
    return [{ id: box.id, kind: box.kind, text, passageId }];
  });
  const failed = ordered.flatMap((box, i) => box.status === "failed" ? [i + 1] : []);
  return <section className="annotation-review manual-selection">
    <h2>Manual selection</h2>
    <fieldset className="box-kinds">
      <legend>Draw your box</legend>
      {boxKinds.map(kind => <label key={kind}>
        <input type="radio" name="next-box" checked={nextKind === kind} onChange={() => setNextKind(kind)} /> {kindLabels[kind]}
      </label>)}
    </fieldset>
    <div className="review-layout">
      <figure className="review-figure">
        <div className="review-photo manual-photo" ref={surface} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={event => finish(event, false)} onPointerCancel={event => finish(event, true)}>
          <img src={props.photoUrl} alt="Scanned page. Drag on it to draw a box." draggable={false} />
          {ordered.map(b => <button key={b.id} type="button" data-box={b.id}
            className={"manual-box " + b.kind} aria-pressed={b.id === selectedId}
            aria-label={`${kindLabels[b.kind]} ${number(b.id)}. Angle ${Math.round(b.region.angle ?? 0)} degrees. Arrow keys move, Shift with arrows resizes, left and right brackets rotate, Delete removes.`}
            style={{ left: pct(b.region.x), top: pct(b.region.y), width: pct(b.region.width), height: pct(b.region.height), transform: `rotate(${b.region.angle ?? 0}deg)` }}
            onClick={() => setSelectedId(b.id)} onKeyDown={event => onBoxKey(event, b)}>
            <span className="manual-chip" aria-hidden="true">{number(b.id)}</span>
            {corners.map(c => <span key={c} data-rotate="" className={"rotate-zone " + c} aria-hidden="true" />)}
            {b.id === selectedId && corners.map(c => <span key={c} data-corner={c} className={"manual-handle " + c} aria-hidden="true" />)}
          </button>)}
          {selected && photoSize.width > 0 && <span className="touch-rotate" aria-hidden="true"
            data-rotate="" data-box={selected.id} style={touchHandle(selected.region, photoSize)}>↻</span>}
          {draft && <div className={"manual-box draft " + nextKind} aria-hidden="true"
            style={{ left: pct(draft.x), top: pct(draft.y), width: pct(draft.width), height: pct(draft.height) }} />}
        </div>
        <figcaption>Drag on the photo to draw a box. Drag a box to move it or a square corner to resize it. To rotate, drag just outside a corner, use the curved arrow on touchscreens, or press [ and ] with the box focused. Each box is read on this device.</figcaption>
      </figure>
      <div className="review-list">
        {groups.map(group => {
          const members = ordered.filter(b => (group.kinds as readonly BoxKind[]).includes(b.kind));
          return members.length > 0 && <div key={group.name}><h3>{group.name}</h3>
            <ul>{members.map(b => <li key={b.id}>
              <button className="annotation-item" aria-pressed={b.id === selectedId} onClick={() => setSelectedId(b.id)}>
                <strong>{number(b.id)} · {kindLabels[b.kind]}</strong>
                {(b.text || status(b)) && <span>{status(b) || b.text}</span>}
                {b.kind !== "passage" && <span>{linkLabel(b)}</span>}
              </button>
              {(b.status === "failed" || b.kind === "passage") && <div className="actions">
                {b.status === "failed" && <button className="retry" onClick={() => void read(b.id, b.region, b.kind)}>Retry reading</button>}
                {b.kind === "passage" && <label className="include-mark"><input type="checkbox"
                  aria-label={`Include printed passage ${number(b.id)} for Cloud AI`} checked={included.has(b.id)}
                  onChange={event => { include(b.id, event.target.checked); setConfirmed(undefined); }} /> Include for Cloud AI</label>}
              </div>}
            </li>)}</ul>
          </div>;
        })}
        {!boxes.length && <p>No boxes yet. Draw one around a handwritten note or a printed passage.</p>}
        <button onClick={() => {
          addBox({ x: .3, y: .4, width: .4, height: .08 }, nextKind, false);
          requestAnimationFrame(() => surface.current?.querySelector<HTMLElement>(".manual-box[aria-pressed=true]")?.focus());
        }}>Add {kindLabels[nextKind].toLowerCase()} box</button>
        <p role="status" className="source">{reading ? `Reading ${reading} ${reading === 1 ? "box" : "boxes"} on this device…` : ""}</p>
      </div>
    </div>
    {selected && <fieldset className="review-editor">
      <legend>Edit box {number(selected.id)}</legend>
      <label htmlFor="box-kind">Box type</label>
      <select id="box-kind" ref={editor} value={selected.kind} onChange={e => changeKind(selected, e.target.value as BoxKind)}>
        {boxKinds.map(kind => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}
      </select>
      <label>{selected.kind === "passage" ? "Printed text" : selected.kind === "note" ? "Note text" : "Visible label"}
        <textarea rows={3} value={selected.text} disabled={selected.status === "reading"}
          onChange={e => { patch(selected.id, { text: e.target.value, status: "ready" }); setConfirmed(undefined); }} /></label>
      {selected.kind !== "passage" && <><label htmlFor="passage-link">Linked passage</label>
        <select id="passage-link" value={selected.linkedPassage === null ? "unlinked" : selected.linkedPassage ?? "auto"}
          onChange={e => {
            const value = e.target.value;
            patch(selected.id, { linkedPassage: value === "auto" ? undefined : value === "unlinked" ? null : value });
            setConfirmed(undefined);
          }}>
          <option value="auto">Automatic · {links.has(selected.id) ? `Passage ${number(links.get(selected.id)!)}` : "Unlinked"}</option>
          <option value="unlinked">Unlinked</option>
          {passages.map(p => <option key={p.id} value={p.id}>Passage {number(p.id)} · {p.text.slice(0, 64) || "Box on photo"}</option>)}
        </select>
      </>}
      <div className="actions">
        <button onClick={() => void read(selected.id, selected.region, selected.kind)} disabled={selected.status === "reading"}>Read again</button>
        <button onClick={() => remove(selected.id)}>Remove box</button>
      </div>
    </fieldset>}
    <div className="review-fields">
      <label>Printed running header<input value={header} onChange={e => { setHeader(e.target.value); setConfirmed(undefined); }} /></label>
    </div>
    <section className="send-preview" aria-label="Cloud AI">
      <h3>Cloud AI</h3>
      {passage && <dl>
        {header.trim() && <><dt>Running header</dt><dd>{header.trim()}</dd></>}
        <dt>Selected passages</dt><dd>{passage}</dd>
      </dl>}
      {waiting ? <p role="status">Reading the selected passages on this device…</p>
        : !passage && <p>{!passages.length ? "Draw a printed passage box to select text for Cloud AI."
          : chosen.length ? "Read the selected passage again or edit its printed text."
          : "Tick Include for Cloud AI beside a printed passage to preview it here."}</p>}
      <button type="button" disabled={!passage || waiting || !!confirmed} onClick={() => {
        record(props.scan, "manual", "succeeded", undefined, { boxCounts: countBoxes(boxes) });
        setConfirmed({ passage, header: header.trim() });
      }}>Send to Cloud AI</button>
    </section>
    {confirmed ? <CloudEnrichment onEdition={setEdition} scan={props.scan} {...confirmed} />
      : <BookDetails message="Send the selected printed text to Cloud AI to look up the book." />}
    <SavePage scan={props.scan} books={props.books} matched={edition} reading={reading > 0} setLabel={label => {
      props.setPageNumber(label);
      setConfirmed(undefined);
    }} omissions={failed.length ? "Unread boxes excluded from this save: " + failed.join(", ") + "." : undefined}
      draft={{ label: props.pageNumber, header, items }} />
  </section>;
}
