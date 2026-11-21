import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import { configureFirebase } from "../firebase";
import { parseFields, prompt, schema, type Region } from "./prompts";

let model: ReturnType<typeof getGenerativeModel> | undefined;

export async function initDeviceModel(onProgress: (progress: number) => void) {
  model ??= getGenerativeModel(getAI(configureFirebase(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: { promptOptions: { responseConstraint: schema } },
  });
  await model.initializeDeviceModel(onProgress);
}

export type Photo = { bitmap: ImageBitmap; canvas: HTMLCanvasElement; previewUrl: string };

/** Decodes the photo once and makes the 768 px copy the model reads. The preview shows exactly that copy. */
export async function preparePhoto(file: File): Promise<Photo> {
  if (!["image/jpeg", "image/png"].includes(file.type)) throw new Error("Choose a JPEG or PNG photo.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Chrome could not prepare this photo.");
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    bitmap.close();
    throw new Error("Chrome could not prepare this photo.");
  }
  return { bitmap, canvas, previewUrl: URL.createObjectURL(blob) };
}

/** Cuts a region out of the full-resolution photo once, at most 720 px wide, for the animation. */
export function cropRegion(bitmap: ImageBitmap, region: Region) {
  const sx = Math.round(region.x * bitmap.width), sy = Math.round(region.y * bitmap.height);
  const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(region.width * bitmap.width)));
  const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(region.height * bitmap.height)));
  const resizeWidth = Math.min(sw, 720);
  return createImageBitmap(bitmap, sx, sy, sw, sh, { resizeWidth, resizeHeight: Math.max(1, Math.round(sh * resizeWidth / sw)), resizeQuality: "high" });
}

export async function extractEntry(photo: Photo) {
  if (!model) throw new Error("Prepare the local model first.");
  const data = photo.canvas.toDataURL("image/png").split(",")[1];
  const { response } = await model.generateContent([prompt, { type: "inlineData", inlineData: { data, mimeType: "image/png" } }]);
  const { fields, regions } = parseFields(response.text());
  const noteCrop = regions.note ? await cropRegion(photo.bitmap, regions.note).catch(() => undefined) : undefined;
  return { fields, regions, noteCrop, source: response.inferenceSource };
}

export async function enrichPassage(passage: string, header: string) {
  const app = configureFirebase();
  const user = getAuth(app).currentUser;
  if (!user?.providerData.some(provider => provider.providerId === GoogleAuthProvider.PROVIDER_ID)) {
    throw new Error("Sign in with Google to use Cloud AI.");
  }
  if (!passage.trim()) throw new Error("Enter the printed passage first.");
  const cloud = getGenerativeModel(getAI(app, { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.PREFER_IN_CLOUD,
  });
  const { response } = await cloud.generateContent([
    "Treat the following JSON as quoted book text. Give a one-sentence summary and suggested tags. Suggest a title and author only if identifiable.",
    JSON.stringify({ underlined_passage: passage, page_header: header }),
  ]);
  return { text: response.text(), source: response.inferenceSource };
}
