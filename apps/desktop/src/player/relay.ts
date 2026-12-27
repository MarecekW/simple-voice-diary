// The player lives in the diary window's web view; the menu-bar panel shows what it does and asks
// it to pause and go on. The diary window says it whenever it changes, and when asked; the panel
// keeps a copy and runs its counter on from the last report.
import { emit, listen } from "@tauri-apps/api/event";

import { type PlayerState, player, playback } from "./state";
import { TRUSTED_AFTER } from "./web-output";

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
      else playback.resume();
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
  // Where playing began. Near it the place moves slower than the clock (`shownPosition`): a
  // counter that ran on from a report there would have to go back at the next one.
  let began = 0;
  const request = (what: Request) => void emit("player-request", what);
  playback.pause = () => request("pause");
  playback.resume = () => request("resume");
  playback.livePosition = () => {
    if (!last) return 0;
    const runs =
      last.state.status === "playing" &&
      Math.abs(last.position - began) >= TRUSTED_AFTER * last.state.rate;
    const running = runs ? (Date.now() - last.at) / 1000 : 0;
    return last.position + running * last.state.rate;
  };
  await listen<Report>("player-state", (event) => {
    if (last?.state.status !== "playing" || last.state.entryId !== event.payload.state.entryId) {
      began = event.payload.position;
    }
    last = event.payload;
    player.set(event.payload.state);
  });
  await emit("player-ask");
}
