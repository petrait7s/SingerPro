import React from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { App } from "./shell/App";
import { installDemoBackend } from "./demo/mock";

if (import.meta.env.VITE_DEMO) installDemoBackend();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
