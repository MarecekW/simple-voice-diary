// The player connected to the diary: where an entry's audio is, which day follows, what Now Playing
// and the media keys are told. `startPlayer` fills in `playback` (`state.ts`), which the views call;
// only the diary window plays, the panel follows it (`relay.ts`).
import {
  dayAfter,
  dayQueue,
  latestDayQueue,
  localParts,
  playableDays,
  queueFrom,
} from "@repo/core";
import i18n from "i18next";

import silence from "../../../mobile/assets/sounds/silence.m4a";
import dayTone from "../../../mobile/assets/sounds/tone-day.m4a";
import entryTone from "../../../mobile/assets/sounds/tone-entry.m4a";
import { appState, diaryNow, recordingOrStarting } from "../lib/app-state";
import { formatDay } from "../lib/dates";
import { core, events } from "../lib/ipc";
import { foundToPlay, searchActions } from "../lib/search";
import { currentSettings } from "../lib/settings";
import { Player, type PlayItem, type PlaySource } from "./engine";
import { type Playback, playback, player } from "./state";
import { WebOutput } from "./web-output";

const stored = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // a computer that keeps nothing starts from the defaults next time
    }
  },
};

/** What the player needs to know of each entry it is given. */
function items(ids: readonly string[]): PlayItem[] {
  const { entries, serverAudio } = diaryNow();
  return ids.flatMap((id) => {
    const entry = entries.find((e) => e.id === id);
    if (entry === undefined) return [];
    const parts = localParts(entry.pinnedAt, entry.pinnedTz);
    return [
      {
        id,
        day: parts.date,
        loudnessLufs: serverAudio[id]?.loudnessLufs ?? null,
        title: entry.title ?? i18n.t("day.untitled"),
        subtitle: `${formatDay(parts.date)} · ${parts.time}`,
      },
    ];
  });
}

/**
 * A file to play an entry from: the stored copy when there is one (the core fetches it if
 * need be), else the capture made here, whose length comes from the diary.
 */
async function sourceOf(item: PlayItem): Promise<PlaySource | null> {
  const found = await core.audioSource(item.id);
  if (found === null) return null;
  if (found.seekable) return { url: found.url, seekable: true };
  const { audio, serverAudio } = diaryNow();
  const ms =
    audio.find((a) => a.entryId === item.id)?.durationMs ?? serverAudio[item.id]?.durationMs;
  return {
    url: found.url,
    seekable: false,
    knownSeconds: ms === undefined ? undefined : ms / 1000,
  };
}

/** Once, in the diary window. */
export function startPlayer(): void {
  const output = new WebOutput({ entry: entryTone, day: dayTone, silence });

  const engine = new Player(output, {
    sourceOf,
    followingDay: (lastId) => {
      const { entries } = diaryNow();
      const day = dayAfter(entries, lastId, Date.now());
      return day === undefined ? [] : items(dayQueue(entries, day, Date.now()));
    },
    isDeleted: (id) => diaryNow().entries.find((e) => e.id === id)?.deletedAt != null,
    settings: currentSettings,
    stored,
    publish: (state) => player.set(state),
  });
  player.set(engine.state);

  /** From this entry on: through what was found, else to the end of its day. */
  const playFrom = (entryId: string) => {
    const found = foundToPlay(entryId);
    // One that was not found (its menu opened in the console) plays as in the diary.
    if (found !== null && found.ids.length > 0)
      engine.play(items(found.ids), { alone: true, source: found.source });
    else engine.play(items(queueFrom(diaryNow().entries, entryId, Date.now())));
  };

  const implementation: Playback = {
    playOrPause(entryId) {
      if (recordingOrStarting()) return;
      const state = engine.state;
      if (state.entryId !== entryId) {
        playFrom(entryId);
      } else if (state.status === "paused") {
        implementation.resume();
      } else {
        engine.pause();
      }
    },
    playFromStart(entryId) {
      if (recordingOrStarting()) return;
      const { entries } = diaryNow();
      const entry = entries.find((e) => e.id === entryId);
      if (entry === undefined) return;
      // A deleted entry plays for itself; nothing follows it.
      if (entry.deletedAt !== null) engine.play(items([entryId]), { alone: true });
      else playFrom(entryId);
    },
    playLatest() {
      if (recordingOrStarting()) return;
      const found = foundToPlay();
      if (found !== null) engine.play(items(found.ids), { alone: true, source: found.source });
      else engine.play(items(latestDayQueue(diaryNow().entries, Date.now())));
    },
    playPause() {
      const status = engine.state.status;
      if (status === "playing" || status === "loading") engine.pause();
      else if (status === "paused") implementation.resume();
      else implementation.playLatest();
    },
    playAlone(entryId) {
      if (recordingOrStarting()) return;
      engine.play(items([entryId]), { alone: true });
    },
    playNextDay() {
      const current = engine.state.entryId;
      if (recordingOrStarting() || current === null) return;
      const { entries } = diaryNow();
      const day = dayAfter(entries, current, Date.now());
      if (day !== undefined) engine.play(items(dayQueue(entries, day, Date.now())));
    },
    playRandomDay() {
      if (recordingOrStarting()) return;
      const { entries } = diaryNow();
      const days = playableDays(entries, Date.now());
      const day = days[Math.floor(Math.random() * days.length)];
      if (day !== undefined) engine.play(items(dayQueue(entries, day, Date.now())));
    },
    pause: () => engine.pause(),
    resume() {
      if (!recordingOrStarting()) engine.resume();
    },
    stop: () => engine.stop(),
    next: () => engine.next(),
    previous: () => engine.previous(),
    setRate: (rate) => engine.setRate(rate),
    rewind: (seconds) => engine.rewind(seconds),
    forward: (seconds) => engine.forward(seconds),
    scrub: (seconds) => engine.scrub(seconds),
    endScrub: () => engine.endScrub(),
    seek: (seconds) => engine.seek(seconds),
    setAutoplay: (on) => engine.setAutoplay(on),
    setAutoplayDays: (on) => engine.setAutoplayDays(on),
    livePosition: () => {
      const { status, scrubbing, elapsed } = engine.state;
      if (scrubbing !== null) return scrubbing;
      return status === "playing" ? output.position() : elapsed;
    },
  };
  Object.assign(playback, implementation);

  void events.fetched((entryId, share) => engine.reportFetched(entryId, share));

  if (import.meta.env.DEV || import.meta.env.TAURI_ENV_DEBUG === "true") {
    void import("../debug/page").then(({ debugPages }) => {
      debugPages.set("playing", () => implementation.playLatest());
    });
  }

  // A recording started from anywhere (the hotkey, the tray) stops what plays and closes the search.
  appState.subscribe(() => {
    if (!recordingOrStarting()) return;
    searchActions.close();
    if (engine.state.status !== "idle") engine.stop();
  });
  mediaSession(engine, implementation);
}

/**
 * Now Playing and the media keys, through the web view's own media session: the entry's
 * name and its day, play, pause, stop, the entry before and after, and the skips.
 */
function mediaSession(engine: Player, implementation: Playback): void {
  if (!("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  const handle = (action: MediaSessionAction, run: () => void) => {
    try {
      session.setActionHandler(action, run);
    } catch {
      // an engine without this action simply does not offer it
    }
  };
  handle("play", () => implementation.playPause());
  handle("pause", () => engine.pause());
  handle("stop", () => engine.stop());
  handle("previoustrack", () => engine.previous());
  handle("nexttrack", () => engine.next());
  handle("seekbackward", () => engine.rewind(15));
  handle("seekforward", () => engine.forward(15));
  let shown: string | null = null;
  player.subscribe(() => {
    const { status, entryId } = engine.state;
    session.playbackState =
      status === "playing" ? "playing" : status === "idle" ? "none" : "paused";
    if (entryId === shown) return;
    shown = entryId;
    const current = engine.current;
    session.metadata =
      current === undefined
        ? null
        : new MediaMetadata({
            title: current.title,
            artist: current.subtitle,
            album: i18n.t("app.name"),
          });
  });
}
