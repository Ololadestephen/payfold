/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import "@fontsource/figtree/latin-400.css";
import "@fontsource/figtree/latin-600.css";
import "@fontsource/newsreader/latin-500-italic.css";
import "./styles/index.css";
import { App } from "./app";

import { resumeGoogleRoute } from "./auth/access";
import { captureInvite } from "./team/directory/link";
captureInvite();
resumeGoogleRoute();
createRoot(document.getElementById("root")!).render(<App />);
