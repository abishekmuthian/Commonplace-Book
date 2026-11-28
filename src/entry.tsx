import { createRoot } from "react-dom/client";
import { isDesktopChrome } from "./browser-support";
import "./style.css";

// Phones open /capture to send photos, so only the scanner needs desktop Chrome.
const route = location.pathname.replace(/\/$/, "") === "/capture" ? import("./PhoneCapture")
  : isDesktopChrome() ? import("./main") : import("./UnsupportedBrowser");
void route.then(({ default: Page }) => createRoot(document.getElementById("root")!).render(<Page />));
