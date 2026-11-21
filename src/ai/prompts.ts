export const prompt = "This is a photo of a book page with a handwritten note. Extract the handwritten note exactly as written, only the printed text that is underlined, the printed running header, and the page number. Use empty strings for missing fields. Do not guess cut-off text. Also give the bounding box of the whole handwritten note, and of the underlined printed text, each as [ymin, xmin, ymax, xmax] with integers from 0 to 1000 relative to the image. Use an empty list for a box you cannot find.";
export const labels = {
  handwritten_note: "Handwritten note",
  underlined_passage: "Underlined passage",
  page_header: "Running header",
  page_number: "Page number",
};
const boxes = ["handwritten_note_box", "underlined_passage_box"] as const;
const box = { type: "array", items: { type: "integer" }, maxItems: 4 };
export const schema = {
  type: "object",
  properties: {
    ...Object.fromEntries(Object.keys(labels).map(key => [key, { type: "string" }])),
    ...Object.fromEntries(boxes.map(key => [key, box])),
  },
  required: [...Object.keys(labels), ...boxes],
  additionalProperties: false,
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

export function parseFields(text: string) {
  const value = JSON.parse(text);
  const fields = Object.entries(labels).map(([key, label]) => {
    if (typeof value?.[key] !== "string") throw new Error("The model returned incomplete fields. Try a clearer crop.");
    return { key, label, value: value[key] as string };
  });
  const regions = {
    note: fields[0].value ? parseRegion(value.handwritten_note_box) : undefined,
    passage: fields[1].value ? parseRegion(value.underlined_passage_box) : undefined,
  };
  return { fields, regions };
}
