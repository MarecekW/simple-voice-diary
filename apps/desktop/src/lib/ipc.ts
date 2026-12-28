// The calls into the app's core (Rust) and the events it sends. Every type here is generated
// from the Rust types (src/generated); the names are the Rust commands'.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { Answer } from "../generated/Answer";
import type { AppState } from "../generated/AppState";
import type { AudioSource } from "../generated/AudioSource";
import type { DiaryData } from "../generated/DiaryData";
import type { Edit } from "../generated/Edit";
import type { Ending } from "../generated/Ending";
import type { HttpMethod } from "../generated/HttpMethod";
import type { Microphone } from "../generated/Microphone";
import type { ServerFound } from "../generated/ServerFound";

export const core = {
  appState: () => invoke<AppState>("app_state"),
  diaryData: () => invoke<DiaryData | null>("diary_data"),
  connect: (address: string) => invoke<ServerFound | null>("connect", { address }),
  signIn: (found: ServerFound, username: string, password: string, displayName: string | null) =>
    invoke<string | null>("sign_in", { found, username, password, displayName }),
  changePassword: (current: string, next: string) =>
    invoke<string | null>("change_password", { current, new: next }),
  signOut: () => invoke<undefined>("sign_out"),
  toggleRecording: () => invoke<string | null>("toggle_recording"),
  stopRecording: (ending: Ending) => invoke<string | null>("stop_recording", { ending }),
  requestMicrophone: () => invoke<undefined>("request_microphone"),
  editEntry: (entryId: string, edit: Edit) => invoke<boolean>("edit_entry", { entryId, edit }),
  deleteEntry: (entryId: string) => invoke<boolean>("delete_entry", { entryId }),
  restoreEntry: (entryId: string) => invoke<boolean>("restore_entry", { entryId }),
  setTagColor: (name: string, color: string | null) =>
    invoke<boolean>("set_tag_color", { name, color }),
  changeSettings: (patch: Record<string, unknown>) => invoke<boolean>("change_settings", { patch }),
  rename: (name: string) => invoke<undefined>("rename", { name }),
  syncNow: () => invoke<undefined>("sync_now"),
  resendRefused: () => invoke<boolean>("resend_refused"),
  audioSource: (entryId: string) => invoke<AudioSource | null>("audio_source", { entryId }),
  api: (method: HttpMethod, path: string, body?: unknown) =>
    invoke<Answer | null>("api", { method, path, body: body ?? null }),
  microphones: () => invoke<Microphone[]>("microphones"),
  chooseMicrophone: (microphone: Microphone | null) =>
    invoke<undefined>("choose_microphone", { microphone }),
  chooseHifi: (on: boolean) => invoke<undefined>("choose_hifi", { on }),
  chooseCache: (days: number | null) => invoke<undefined>("choose_cache", { days }),
  removeOlderCopies: () => invoke<undefined>("remove_older_copies"),
  prepareAudio: (entryId: string) => invoke<string | null>("prepare_audio", { entryId }),
  saveAudio: (entryId: string, target: string) =>
    invoke<boolean>("save_audio", { entryId, target }),
  setHotkey: (shortcut: string | null) => invoke<boolean>("set_hotkey", { shortcut }),
  takeHotkey: () => invoke<undefined>("take_hotkey"),
  /** The Mac's share picker for an entry's audio, named `name`, at a point in the window. */
  shareAudio: (entryId: string, name: string, x: number, y: number) =>
    invoke<boolean>("share_audio", { entryId, name, x, y }),
  openDiary: () => invoke<undefined>("open_diary"),
  panelDrawn: () => invoke<undefined>("panel_drawn"),
};

export const events = {
  state: (handle: (state: AppState) => void) => listen<AppState>("state", (e) => handle(e.payload)),
  changed: (handle: () => void) => listen("changed", () => handle()),
  level: (handle: (level: number) => void) => listen<number>("level", (e) => handle(e.payload)),
  /** An entry saved to be named: the diary window opens it in the inspector. */
  inspect: (handle: (entryId: string) => void) =>
    listen<string>("inspect", (e) => handle(e.payload)),
  fetched: (handle: (entryId: string, share: number) => void) =>
    listen<[string, number]>("fetched", (e) => handle(e.payload[0], e.payload[1])),
};
