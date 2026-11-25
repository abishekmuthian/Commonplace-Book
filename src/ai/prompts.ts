const singlePrompt = `This is a photo of a book page which may have a handwritten note. Extract the handwritten note exactly as written, the first separately marked printed passage that is underlined or highlighted, the printed running header, and the page number. A pen line of any colour drawn just below printed words underlines them, even when it sits between two printed lines or a margin bracket or arrow leads to it. Keep consecutive marked lines of the same quotation together. A bracket or arrow alone marks nothing. Underlining, highlighting or pointing at printed words does not make them handwriting. Typeset book text is never handwriting. Leave handwritten_note empty if there is no handwriting. Leave underlined_passage empty when there are no marked words. Use empty strings for missing fields. Do not guess cut-off text. Also give the bounding box of the whole handwritten note, and of the underlined or highlighted printed text, each as [ymin, xmin, ymax, xmax] with integers from 0 to 1000 relative to the image. Use an empty list for a box you cannot find.
If there are more handwritten notes, put only those other handwritten comments and their boxes in additional_handwritten_notes, in reading order. Keep wrapped lines of the same comment together. Omit additional_handwritten_notes on pages with one or zero notes.
Read down the whole page. Put the first quotation with underlining or highlighter ink in underlined_passage. Put EVERY later, separately underlined or highlighted quotation in additional_passages with its exact printed text and tight box, in reading order. If there is only one quotation or none, return an empty additional_passages array. Only include a quotation if you can see ink directly under or behind its printed words. Stop at its last marked word, even if the next line continues the paragraph. Skip unmarked print, margin notes and sticky notes.
Trace any hand-drawn connector from a margin note to the marked print, including a long bracket ending in an arrow. In arrows give tail [y,x] at the note end and head [y,x] at the pointed tip (0–1000 page coordinates). Report this even when the quotation is unreadable. An underline itself is not a connector. Omit absent notes and arrows arrays.`;
const box = { type: "array", items: { type: "integer" }, maxItems: 4 };
const properties = {
  handwritten_note: { type: "string" },
  underlined_passage: { type: "string" },
  page_header: { type: "string" },
  page_number: { type: "string" },
  handwritten_note_box: box,
  underlined_passage_box: box,
};
const textBoxList = {
  type: "array",
  items: {
    type: "object",
    properties: { text: { type: "string" }, box },
    required: ["text", "box"], additionalProperties: false,
  },
};
const point = { type: "array", items: { type: "integer" }, minItems: 2, maxItems: 2 };
const arrowList = { type: "array", items: { type: "object", properties: { tail: point, head: point },
  required: ["tail", "head"], additionalProperties: false } };
export const recoveryFormat = {
  type: "object", properties: { passages: textBoxList }, required: ["passages"], additionalProperties: false,
};
export type ArrowPoint = { x: number; y: number };
export type PageArrow = { tail: ArrowPoint; head: ArrowPoint };

function readPoint(value: unknown): ArrowPoint | undefined {
  if (Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)) {
    return { x: value[1] / 1000, y: value[0] / 1000 };
  }
}

export const quickFormat = {
  prompt: singlePrompt,
  schema: { type: "object", properties: { ...properties, additional_passages: textBoxList, additional_handwritten_notes: textBoxList, arrows: arrowList }, required: [...Object.keys(properties), "additional_passages"], additionalProperties: false },
};

/** A region of the photo as fractions (0 to 1) of its width and height. */
export type Region = { x: number; y: number; width: number; height: number };

/**
 * Turns a model box ([ymin, xmin, ymax, xmax] on a 0–1000 scale) into a region.
 * The on-device model's boxes are unverified, so anything malformed, inverted,
 * tiny or covering nearly the whole page is dropped and the animation falls back to text.
 */
export function parseRegion(value: unknown): Region | undefined {
  if (!Array.isArray(value) || value.length !== 4) return;
  if (!value.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000)) return;
  const [ymin, xmin, ymax, xmax] = (value as number[]).map(n => n / 1000);
  const width = xmax - xmin, height = ymax - ymin;
  if (width < .03 || height < .015) return;
  if (width * height > .85) return;
  return { x: xmin, y: ymin, width, height };
}

/** The share of the smaller region that lies inside the other one (0 to 1). */
export function overlapRatio(a: Region, b: Region) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return width * height / Math.min(a.width * a.height, b.width * b.height);
}

export class ExtractionResponseError extends Error {
  constructor(readonly reason: "unreadable_response" | "incomplete_response") {
    super("Chrome returned an incomplete transcription. Try a single page or a closer crop with fewer annotations.");
  }
}

export function words(text: string) {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(" ") ?? "";
}

// A wrapped tail of a handwritten comment can be repeated in the passage field.
export function noteMatch(quoted: string, noteWords: string[]) {
  if (!quoted) return;
  if (noteWords.some(note => note.endsWith(` ${quoted}`))) return "ending";
  if (noteWords.includes(quoted)) return "exact";
}

/** What became of the model's passage text: present, empty, or held as a repeat of a note's ending. */
export type PassageText = "present" | "empty" | "repeats_handwriting";

export function parseFields(text: string) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ExtractionResponseError("unreadable_response");
  }
  if (typeof value?.underlined_passage !== "string" || typeof value.page_header !== "string" || typeof value.page_number !== "string") {
    throw new ExtractionResponseError("incomplete_response");
  }
  const notes: { text: string; region?: Region }[] = [];
  const extra = value.additional_handwritten_notes === undefined ? [] : value.additional_handwritten_notes;
  if (typeof value.handwritten_note !== "string" || !Array.isArray(extra)) throw new ExtractionResponseError("incomplete_response");
  const entries = [{ text: value.handwritten_note, box: value.handwritten_note_box }, ...extra];
  for (const note of entries) {
    if (typeof note?.text !== "string") throw new ExtractionResponseError("incomplete_response");
    if (note.text.trim()) notes.push({ text: note.text.trim(), region: parseRegion(note.box) });
  }
  const extraPassages = value.additional_passages === undefined ? [] : value.additional_passages;
  if (!Array.isArray(extraPassages)) throw new ExtractionResponseError("incomplete_response");
  const noteWords = notes.map(note => words(note.text));
  const passages = [{ text: value.underlined_passage, box: value.underlined_passage_box }, ...extraPassages].map(item => {
    if (typeof item?.text !== "string") throw new ExtractionResponseError("incomplete_response");
    const text: string = item.text.trim();
    const match = noteMatch(words(text), noteWords);
    const repeatsEnding = match === "ending";
    const passageText: PassageText = repeatsEnding ? "repeats_handwriting" : text ? "present" : "empty";
    return { text, region: text && !repeatsEnding ? parseRegion(item.box) : undefined,
      needsReview: !!match, passageText };
  });
  const arrows: PageArrow[] = [];
  if (Array.isArray(value.arrows)) {
    for (const item of value.arrows) {
      const tail = readPoint(item?.tail), head = readPoint(item?.head);
      if (tail && head && (tail.x !== head.x || tail.y !== head.y)) arrows.push({ tail, head });
    }
  }
  return { notes, passages, arrows, header: value.page_header.trim() as string, pageNumber: value.page_number.trim() as string };
}

export class PassageNotesError extends Error {
  constructor(readonly reason: "unreadable_notes" | "incomplete_notes", message: string) {
    super(message);
  }
}

export function parsePassageNotes(text: string) {
  const trimmed = text.trim();
  const fenced = /^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i.exec(trimmed);
  let data;
  try {
    data = JSON.parse(fenced?.[1] ?? trimmed);
  } catch {
    throw new PassageNotesError("unreadable_notes", "Cloud AI returned unreadable passage notes. Please retry.");
  }
  if (typeof data?.notes !== "string" || typeof data.title !== "string" || typeof data.author !== "string") {
    throw new PassageNotesError("incomplete_notes", "Cloud AI returned incomplete passage notes. Please retry.");
  }
  return { text: data.notes as string, title: data.title.trim() as string, author: data.author.trim() as string };
}
