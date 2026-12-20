/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/newsreader/latin-500-italic.css";
import "./style.css";
import { App } from "./app";

createRoot(document.getElementById("root")!).render(<App />);
