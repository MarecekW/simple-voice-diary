// The player lives in the diary window's web view; the menu-bar panel shows what it does and asks
// it to pause and go on. The diary window says it whenever it changes, and when asked; the panel
// keeps a copy and runs its counter on from the last report.
import { emit, listen } from "@tauri-apps/api/event";

import { pressPlayPause } from "./key-sound";
import { type PlayerState, player, playback } from "./state";

interface Report {
  state: PlayerState;
  position: number;
  at: number;
}

type Request = "pause" | "resume";

/** In the diary window: tells the panel what the player does, and does what the panel asks. */
export function relayPlayer(): () => void {
  const report = () =>
    void emit("player-state", {
      state: player.get(),
      position: playback.livePosition(),
      at: Date.now(),
    } satisfies Report);
  const stop = player.subscribe(report);
  const listening = [
    listen("player-ask", report),
    listen<Request>("player-request", (event) => {
      if (event.payload === "pause") playback.pause();
      else if (player.get().status === "paused") pressPlayPause();
    }),
  ];
  return () => {
    stop();
    for (const heard of listening) void heard.then((unlisten) => unlisten());
  };
}

/** In the panel: follows the diary window's player. */
export async function followPlayer(): Promise<void> {
  let last: Report | null = null;
  const request = (what: Request) => void emit("player-request", what);
  playback.pause = () => request("pause");
  playback.resume = () => request("resume");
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
