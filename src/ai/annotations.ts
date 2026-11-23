import type { Region } from "./prompts";
import type { TabCandidate } from "./page-tabs";

export const kindLabels = {
  passage: "Printed passage", note: "Handwritten note", sticky: "Sticky note", tab: "Page tab",
};
export type BoxKind = keyof typeof kindLabels;
export const boxKinds = Object.keys(kindLabels) as BoxKind[];

/** A reader-adjustable box on the page photo and the text read from it on this device. */
export type PageBox = {
  id: string; kind: BoxKind; region: Region; text: string;
  status: "ready" | "reading" | "failed";
  /** Passages the reader drew start selected; automatic ones wait for a tick. */
  drawn?: boolean;
};

type AutoResult = { notes: { text: string; region?: Region }[]; passage: string; passageRegion?: Region };

/** Pre-draws the automatic boxes that passed the box checks. Rejected boxes are known to be wrong, so they are left out. */
export function boxesFromAuto(result: AutoResult, tabs: TabCandidate[]): PageBox[] {
  const box = (kind: BoxKind, region: Region, text: string): PageBox => ({ id: crypto.randomUUID(), kind, region, text, status: "ready" });
  return [
    ...(result.passageRegion ? [box("passage", result.passageRegion, result.passage)] : []),
    ...result.notes.flatMap(note => note.region ? [box("note", note.region, note.text)] : []),
    ...tabs.map(tab => box("tab", tab.region, "")),
  ];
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
