import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import { configureFirebase } from "../firebase";
import { parseFields, prompt, schema } from "./prompts";

let model: ReturnType<typeof getGenerativeModel> | undefined;

export async function initDeviceModel(onProgress: (progress: number) => void) {
  model ??= getGenerativeModel(getAI(configureFirebase(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: { promptOptions: { responseConstraint: schema } },
  });
  await model.initializeDeviceModel(onProgress);
}

export async function extractEntry(file: File) {
  if (!model) throw new Error("Prepare the local model first.");
  if (!["image/jpeg", "image/png"].includes(file.type)) throw new Error("Choose a JPEG or PNG photo.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Chrome could not prepare this photo.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const data = canvas.toDataURL("image/png").split(",")[1];
  const { response } = await model.generateContent([prompt, { type: "inlineData", inlineData: { data, mimeType: "image/png" } }]);
  return { fields: parseFields(response.text()), source: response.inferenceSource };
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
