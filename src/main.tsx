import React from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { App } from "./shell/App";

async function boot() {
  // Preview builds only (VITE_DEMO=1). In the shipped app this branch and the sample data are compiled out.
  if (__DEMO__) {
    const demo = await import("./demo/mock");
    demo.installDemoBackend();
  }
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
void boot();
