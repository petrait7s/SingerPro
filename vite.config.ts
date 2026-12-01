import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

declare const process: { env: Record<string, string | undefined> };
// Preview builds (VITE_DEMO=1) bundle the sample-data backend; the shipped app compiles it out entirely.
const demo = !!process.env.VITE_DEMO;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __DEMO__: JSON.stringify(demo) },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: "es2022",
    sourcemap: false,
    // The single-file preview needs one bundle; the app keeps normal chunking.
    rollupOptions: { output: { inlineDynamicImports: demo } },
  },
  test: { environment: "jsdom", globals: true, include: ["src/**/*.test.{ts,tsx}"] },
});
