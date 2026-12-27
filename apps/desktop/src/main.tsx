import "./styles.css";
import "./i18n";

import { QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app";
import { Panel } from "./beside/panel";
import { connectToCore, queryClient } from "./lib/app-state";
import { followPlayer } from "./player/relay";
import { startPlayer } from "./player/start";

/** The diary window, or the panel beside it (`src-tauri/src/windows.rs`). */
const kind = new URLSearchParams(window.location.search).get("window");

if (import.meta.env.DEV || import.meta.env.TAURI_ENV_DEBUG === "true") {
  const report = (message: string) => void invoke("debug_log", { message });
  window.addEventListener("error", (e) => {
    report(`${e.message} at ${e.filename}:${String(e.lineno)}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    report(`unhandled: ${String(e.reason)}`);
  });
  if (kind === null) {
    void import("./debug/self-test").then(({ runSelfTest }) => runSelfTest());
    void import("./debug/page").then(({ openDebugPage }) => openDebugPage());
  }
}

// The web view's own menu (Reload) has no place in the app; in a field it is cut, copy and paste.
window.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof Element && e.target.closest("input, textarea") !== null))
    e.preventDefault();
});

if (kind === null) startPlayer();

const Root = kind === "panel" ? Panel : App;
// The panel's window is see-through: only its plate shows.
if (kind !== null) document.documentElement.classList.add("beside");

const root = document.getElementById("root");
if (root) {
  // The first frame shows the real state: nothing is drawn before the core has answered.
  void connectToCore()
    .then(() => (kind === null ? undefined : followPlayer()))
    .then(() =>
      createRoot(root).render(
        <StrictMode>
          <QueryClientProvider client={queryClient}>
            <Root />
          </QueryClientProvider>
        </StrictMode>,
      ),
    );
}
