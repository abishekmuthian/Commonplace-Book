export const prompt = "This is a photo of a book page with a handwritten note. Extract the handwritten note exactly as written, only the printed text that is underlined, the printed running header, and the page number. Use empty strings for missing fields. Do not guess cut-off text.";
export const labels = {
  handwritten_note: "Handwritten note",
  underlined_passage: "Underlined passage",
  page_header: "Running header",
  page_number: "Page number",
};
export const schema = {
  type: "object",
  properties: Object.fromEntries(Object.keys(labels).map(key => [key, { type: "string" }])),
  required: Object.keys(labels),
  additionalProperties: false,
};
export function parseFields(text: string) {
  const value = JSON.parse(text);
  return Object.entries(labels).map(([key, label]) => {
    if (typeof value?.[key] !== "string") throw new Error("The model returned incomplete fields. Try a clearer crop.");
    return { key, label, value: value[key] as string };
  });
}
