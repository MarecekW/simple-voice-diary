import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Tauri expects a fixed port and fails if it is taken, rather than moving to another.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // TAURI_ENV_DEBUG is set by the Tauri CLI for a debug build: debug-only tooling reads it.
  envPrefix: ["VITE_", "TAURI_ENV_"],
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: {
    target: ["es2022", "safari17"],
    outDir: "dist",
    // A small file would be put into the code as a data: URL, and the app's content policy
    // plays no sound from one.
    assetsInlineLimit: (file) => (file.endsWith(".m4a") ? false : undefined),
  },
});
