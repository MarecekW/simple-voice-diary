// Debug builds only: plays the two files the Rust side made and reports what the web view
// did, for `--self-test`. A script cannot click the app, so the app checks itself.
import { invoke } from "@tauri-apps/api/core";

import keyTone from "../../../mobile/assets/sounds/key.m4a";
import silence from "../../../mobile/assets/sounds/silence.m4a";
import dayTone from "../../../mobile/assets/sounds/tone-day.m4a";
import entryTone from "../../../mobile/assets/sounds/tone-entry.m4a";
import { Player } from "../player/engine";
import { WebOutput } from "../player/web-output";

interface Plan {
  adts: string;
  m4a: string;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function event(audio: HTMLAudioElement, name: string, ms: number): Promise<boolean> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(false), ms);
    audio.addEventListener(
      name,
      () => {
        clearTimeout(timer);
        done(true);
      },
      { once: true },
    );
  });
}

async function check(url: string) {
  const audio = new Audio(url);
  audio.preload = "auto";
  audio.volume = 0.02;
  const report: Record<string, unknown> = { src: audio.src };
  report.metadata = await event(audio, "loadedmetadata", 5000);
  report.duration = audio.duration;
  try {
    await audio.play();
    report.playWithoutClick = "ok";
  } catch (error) {
    report.playWithoutClick = String(error);
    return report;
  }
  await wait(1500);
  report.after1500ms = audio.currentTime;
  audio.preservesPitch = true;
  report.preservesPitch = "preservesPitch" in audio;
  audio.playbackRate = 2;
  const before = audio.currentTime;
  await wait(3000);
  report.advanceIn3sAt2x = audio.currentTime - before;
  audio.playbackRate = 1;
  const hidden = audio.currentTime;
  await invoke("self_test_hide", { ms: 3000 });
  report.advanceIn3sHidden = audio.currentTime - hidden;
  report.seekable = audio.seekable.length > 0 ? audio.seekable.end(0) : 0;
  audio.currentTime = 2;
  report.seeked = await event(audio, "seeked", 3000);
  report.afterSeek = audio.currentTime;
  audio.pause();
  report.error = audio.error?.message ?? null;
  return report;
}

/** Whether the app may play a sound it ships: heard to its end, or (the long ones) begun. */
async function plays(url: string): Promise<string> {
  const audio = new Audio(url);
  audio.volume = 0.02;
  try {
    await audio.play();
    await wait(300);
    return audio.currentTime > 0 ? "ok" : "did not advance";
  } catch (error) {
    return String(error);
  } finally {
    audio.pause();
  }
}

/**
 * The real player through a queue of two: the stored copy, then the capture. The step from
 * the first to the second is timed by its sound, and happens with the window hidden.
 */
async function checkQueue(plan: Plan) {
  const output = new (class extends WebOutput {
    override setVolume(volume: number) {
      super.setVolume(volume * 0.02);
    }
  })({ entry: entryTone, day: dayTone, silence });
  let stepStarted = 0;
  let secondAt = 0;
  const player = new Player(output, {
    sourceOf: (item) =>
      Promise.resolve(
        item.id === "first"
          ? { url: plan.m4a, seekable: true }
          : { url: plan.adts, seekable: false },
      ),
    followingDay: () => [],
    settings: () => ({
      transitionSounds: true,
      transitionSoundVolume: 0.02,
      loudnessMatching: true,
      playbackGapMs: 1000,
    }),
    stored: { get: () => null, set: () => undefined },
    publish: (state) => {
      if (state.entryId === "second" && state.status === "loading" && stepStarted === 0) {
        stepStarted = performance.now();
      }
      if (state.entryId === "second" && state.status === "playing" && secondAt === 0) {
        secondAt = performance.now();
      }
    },
  });
  const item = (id: string) => ({
    id,
    day: "2026-11-27",
    loudnessLufs: null,
    title: id,
    subtitle: "",
  });
  player.play([item("first"), item("second")]);
  for (let i = 0; i < 50 && player.state.status !== "playing"; i += 1) await wait(100);
  const firstPlayed = player.state.status === "playing";
  player.seek(Math.max(0, player.state.duration - 0.5));
  // The end of the first entry and the step come while the window is hidden.
  await invoke("self_test_hide", { ms: 4000 });
  const report = {
    firstPlayed,
    secondPlayed: player.state.entryId === "second" && player.state.status === "playing",
    stepMs: secondAt > 0 && stepStarted > 0 ? Math.round(secondAt - stepStarted) : null,
    secondSeekable: player.state.seekable,
  };
  player.stop();
  return report;
}

export async function runSelfTest(): Promise<void> {
  const plan = await invoke<Plan | null>("self_test_plan");
  if (!plan) return;
  const probe = new Audio();
  const report = {
    userAgent: navigator.userAgent,
    canPlay: ["audio/aac", "audio/mp4", 'audio/mp4; codecs="mp4a.40.2"'].map(
      (type) => `${type}: ${probe.canPlayType(type)}`,
    ),
    adts: await check(plan.adts),
    m4a: await check(plan.m4a),
    sounds: {
      key: await plays(keyTone),
      entry: await plays(entryTone),
      day: await plays(dayTone),
      silence: await plays(silence),
    },
    queue: await checkQueue(plan),
  };
  await invoke("self_test_done", { report });
}
