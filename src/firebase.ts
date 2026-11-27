import { initializeApp } from "firebase/app";
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

let configuredApp: ReturnType<typeof initializeApp> | undefined;

let appCheck: ReturnType<typeof initializeAppCheck>;
export function libraryAppCheckToken() { return getToken(appCheck); }

export function configureFirebase() {
  if (configuredApp) return configuredApp;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;
  const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
  if (!projectId || !apiKey || !appId || !siteKey) {
    throw new Error("Firebase setup is incomplete. Fill in .env.local using .env.example and restart Vite.");
  }
  if (import.meta.env.DEV && ["localhost", "127.0.0.1"].includes(location.hostname)) {
    const token = import.meta.env.VITE_APP_CHECK_DEBUG_TOKEN;
    if (!token) throw new Error("Add your registered App Check debug token to .env.local and restart Vite.");
    Object.assign(self, { FIREBASE_APPCHECK_DEBUG_TOKEN: token });
  }
  const app = initializeApp({ projectId, apiKey, appId });
  appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
  configuredApp = app;
  return app;
}
