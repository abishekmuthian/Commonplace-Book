import { alignedDistance, pointDistance, type BoxRegion } from "./box-geometry";
import type { PageArrow, Region } from "./prompts";
import type { TabCandidate } from "./page-tabs";

export const kindLabels = {
  passage: "Printed passage", note: "Handwritten note", sticky: "Sticky note", tab: "Page tab",
};
export type BoxKind = keyof typeof kindLabels;
export const boxKinds = Object.keys(kindLabels) as BoxKind[];

/** A reader-adjustable box on the page photo and the text read from it on this device. */
export type PageBox = {
  id: string; kind: BoxKind; region: BoxRegion; text: string;
  status: "ready" | "reading" | "failed";
  /** Passages the reader drew start selected; automatic ones wait for a tick. */
  drawn?: boolean;
  /** Undefined follows automatic matching; null keeps the note unlinked. */
  linkedPassage?: string | null;
};

type LocatedText = { id: string; text: string; region?: BoxRegion };
type AutoResult = { notes: LocatedText[]; passages: LocatedText[] };

/** Pre-draws the usable automatic regions, keeping their scan IDs. */
export function boxesFromAuto(result: AutoResult, tabs: TabCandidate[]): PageBox[] {
  const box = (kind: BoxKind, region: Region, text: string, id: string = crypto.randomUUID()): PageBox => ({ id, kind, region, text, status: "ready" });
  return [
    ...result.passages.flatMap(p => p.region ? [box("passage", p.region, p.text, p.id)] : []),
    ...result.notes.flatMap(n => n.region ? [box("note", n.region, n.text, n.id)] : []),
    ...tabs.map(tab => box("tab", tab.region, "")),
  ];
}

/** Conservative text evidence for a single pair whose positions could not be verified.
 * Require two distinct terms, including a capitalized term beyond the opening word.
 * Fold related -ist/-ism forms so a question about an idea can match its adjective.
 */
export function sharesSubject(note: string, passage: string) {
  function terms(text: string) {
    const found = new Map<string, boolean>();
    const words = text.normalize("NFKC").match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
    for (const [index, word] of words.entries()) {
      if (word.length < 5) continue;
      const term = word.toLowerCase().replace(/(ism|ist)s?$/u, "");
      if (term.length < 4) continue;
      found.set(term, found.get(term) || (index > 0 && /^\p{Lu}/u.test(word)));
    }
    return found;
  }
  const printed = terms(passage);
  let shared = 0, hasName = false;
  for (const [term, capitalized] of terms(note)) {
    if (!printed.has(term)) continue;
    shared++;
    if (capitalized || printed.get(term)) hasName = true;
  }
  return shared >= 2 && hasName;
}

export function matchPassages(notes: LocatedText[], passages: LocatedText[], arrows: PageArrow[], width: number, height: number) {
  const unit = Math.min(width, height);
  const links = new Map<string, string>();
  const arrowTargets = new Map<string, Set<string | undefined>>();
  function near(point: PageArrow["head"], items: LocatedText[]) {
    return items.filter(item => {
      if (!item.region) return false;
      return pointDistance(item.region, point, { width, height }) <= .03 * unit;
    });
  }
  for (const arrow of arrows) {
    const tails = near(arrow.tail, notes), heads = near(arrow.head, passages);
    for (const note of tails) {
      const targets = arrowTargets.get(note.id) ?? new Set<string | undefined>();
      targets.add(tails.length === 1 && heads.length === 1 ? heads[0].id : undefined);
      arrowTargets.set(note.id, targets);
    }
  }
  for (const note of notes) {
    if (!note.region) continue;
    const targets = arrowTargets.get(note.id);
    if (targets) {
      const [target] = targets;
      if (targets.size === 1 && target) links.set(note.id, target);
      continue;
    }
    const nearby = [];
    for (const passage of passages) {
      if (!passage.region) continue;
      const distance = alignedDistance(note.region, passage.region, { width, height });
      if (distance <= .1 * unit) nearby.push({ id: passage.id, distance });
    }
    nearby.sort((a, b) => a.distance - b.distance);
    const [first, second] = nearby;
    if (first && (!second || second.distance - first.distance > .03 * unit)) links.set(note.id, first.id);
  }
  return links;
}

export function countBoxes(boxes: PageBox[]) {
  const counts: Partial<Record<BoxKind, number>> = {};
  for (const b of boxes) counts[b.kind] = (counts[b.kind] ?? 0) + 1;
  return counts;
}

const string = { type: "string" };
export const boxReadFormat = { type: "object", properties: { text: string }, required: ["text"], additionalProperties: false };

export const boxPrompts: Record<BoxKind, string> = {
  passage: "This image is a crop of a printed book page. Transcribe the printed text exactly, in reading order. Join a word hyphenated across a line break. Ignore handwriting, pen lines, arrows, brackets and highlighter. Do not guess words cut off at the edges. Return empty text if there is no printed text.",
  note: "This image is a crop of a book page showing a reader's handwritten note. Transcribe the handwriting exactly as written, keeping wrapped lines together. Ignore printed text. Do not guess illegible or cut-off words. Return empty text if there is no handwriting.",
  sticky: "This image shows a piece of paper attached to a book page. Transcribe any writing visible on it. Return empty text if it is blank.",
  tab: "This image shows a page tab or marker on a book page. Transcribe any label visible on it. Return empty text if it is blank.",
};
