// The player lives in the diary window's web view; the menu-bar panel only shows what it does.
// The diary window says it whenever it changes, and when asked; the panel keeps a copy and runs
// its counter on from the last report.
import { emit, listen } from "@tauri-apps/api/event";

import { type PlayerState, player, playback } from "./state";

interface Report {
  state: PlayerState;
  position: number;
  at: number;
}

/** In the diary window: tells the other windows what the player does. */
export function relayPlayer(): () => void {
  const report = () =>
    void emit("player-state", {
      state: player.get(),
      position: playback.livePosition(),
      at: Date.now(),
    } satisfies Report);
  const stop = player.subscribe(report);
  const asked = listen("player-ask", report);
  return () => {
    stop();
    void asked.then((unlisten) => {
      unlisten();
    });
  };
}

/** In the panel: follows the diary window's player. */
export async function followPlayer(): Promise<void> {
  let last: Report | null = null;
  playback.livePosition = () => {
    if (!last) return 0;
    const running = last.state.status === "playing" ? (Date.now() - last.at) / 1000 : 0;
    return last.position + running * last.state.rate;
  };
  await listen<Report>("player-state", (event) => {
    last = event.payload;
    player.set(event.payload.state);
  });
  await emit("player-ask");
}
