import type { InferenceSource } from "firebase/ai";

export function inferenceSourceLabel(source: InferenceSource | undefined) {
  if (source === "on_device") return "On device";
  if (source === "in_cloud") return "In Cloud";
  return source ?? "Unreported by SDK";
}
