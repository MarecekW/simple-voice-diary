// An entry's audio handed to another app (the share sheet: Messenger, mail) or written to a
// folder the user picks. The file is the one the player would play, named as the server's
// export names it.
import { audioFileBase } from "@repo/core";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "~/lib/secure-store";
import * as Sharing from "expo-sharing";

import { sourceOf, type PlayItem } from "~/lib/player";

export type AudioOut = Pick<PlayItem, "id" | "stored"> & {
  title: string | null;
  pinnedAt: string;
  pinnedTz: string;
};
/** Done; or nothing to hand over (not on the phone and not to be had); or the user changed their mind. */
export type Outcome = "done" | "none" | "cancelled";

/** The stored copy is MP4 audio, as the server sends it; a capture is raw AAC. */
const MIME: Record<string, string> = { ".m4a": "audio/mp4", ".aac": "audio/aac" };

/**
 * Copies under readable names. The receiving app may read its copy after the share sheet
 * has closed, so they are cleared before the next share and at launch, never right after.
 */
const shareFolder = (): Directory => new Directory(Paths.cache, "share");

export function clearSharedCopies(): void {
  try {
    for (const folder of [shareFolder(), saveFolder()]) if (folder.exists) folder.delete();
  } catch {
    // a leftover copy is cleared next time
  }
}

async function audioOf(
  entry: AudioOut,
): Promise<{ file: File; base: string; extension: string; mime: string } | undefined> {
  const source = await sourceOf(entry);
  if (source === undefined) return undefined;
  const extension = source.file.extension;
  return {
    file: source.file,
    base: audioFileBase(entry),
    extension,
    mime: MIME[extension] ?? "audio/*",
  };
}

/** A copy of `file` named `name`, alone in `folder`: a folder or an app receives it by that name. */
async function copyNamed(file: File, folder: Directory, name: string): Promise<File> {
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  const copy = new File(folder, name);
  await file.copy(copy);
  return copy;
}

/** Opens the share sheet with the entry's audio. `wanted` says whether the user still waits for it. */
export async function shareAudio(entry: AudioOut, wanted: () => boolean): Promise<Outcome> {
  const audio = await audioOf(entry);
  if (audio === undefined) return "none";
  if (!wanted()) return "cancelled";
  const copy = await copyNamed(audio.file, shareFolder(), `${audio.base}${audio.extension}`);
  await Sharing.shareAsync(copy.uri, { mimeType: audio.mime });
  return "done";
}

/** The folder audio was last saved to: a setting of this phone. */
const SAVE_FOLDER_KEY = "pref-save-folder";
/** Where the copy being saved is named; emptied as soon as it has been written. */
const saveFolder = (): Directory => new Directory(Paths.cache, "save");

/** `base`, else `base_2`, `base_3`…: the first name not taken in the folder, as the export numbers them. */
function freeName(folder: Directory, base: string, extension: string): string {
  const taken = new Set(folder.list().map((item) => item.name));
  let name = `${base}${extension}`;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}${extension}`;
  return name;
}

/** Writes the entry's audio into a folder the user picks (Downloads, a cloud drive). */
export async function saveAudio(entry: AudioOut, wanted: () => boolean): Promise<Outcome> {
  const audio = await audioOf(entry);
  if (audio === undefined) return "none";
  if (!wanted()) return "cancelled";
  let folder: Directory;
  try {
    // Opens where the last one was saved: Android lets no app write into Download itself,
    // so the user picks or makes a folder once, and it is there for them the next time.
    folder = await Directory.pickDirectoryAsync(SecureStore.getItem(SAVE_FOLDER_KEY) ?? undefined);
  } catch {
    // The picker throws only when it is closed without a choice.
    return "cancelled";
  }
  SecureStore.setItem(SAVE_FOLDER_KEY, folder.uri);
  // Copied into the folder, which names the file after the copy: so the copy is named first.
  // File to file: an entry of eight hours is about 230 MB, never held in memory.
  try {
    const copy = await copyNamed(
      audio.file,
      saveFolder(),
      freeName(folder, audio.base, audio.extension),
    );
    await copy.copy(folder);
  } finally {
    const named = saveFolder();
    if (named.exists) named.delete();
  }
  return "done";
}
