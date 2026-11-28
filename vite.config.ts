import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const origin = loadEnv(mode, process.cwd(), "VITE_PHONE_CAPTURE_ORIGIN").VITE_PHONE_CAPTURE_ORIGIN?.trim();
  if (!origin) return {};

  const { protocol, hostname } = new URL(origin);
  if (protocol !== "https:" || hostname.startsWith(".")) {
    throw new Error("VITE_PHONE_CAPTURE_ORIGIN must be an HTTPS URL with an exact hostname.");
  }
  return { server: { allowedHosts: [hostname] } };
});
