/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import "@fontsource/figtree/latin-400.css";
import "@fontsource/figtree/latin-600.css";
import "@fontsource/newsreader/latin-500-italic.css";
import "./styles/index.css";
import { App } from "./app";

import { returningFromGoogle } from "./auth/access";
// Keep callback parameters intact until Privy validates them and cleans up the URL.
if (location.pathname === "/" && !location.hash && returningFromGoogle()) {
  history.replaceState(
    history.state,
    "",
    location.pathname + location.search + "#/dashboard",
  );
}
createRoot(document.getElementById("root")!).render(<App />);
