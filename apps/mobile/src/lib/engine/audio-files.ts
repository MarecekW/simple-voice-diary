import { setAudioModeAsync } from "expo-audio";
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

/**
 * Where recordings live: app-private, persistent storage (never a cache directory). It is
 * the folder expo-audio writes a recording into, which it names differently per platform.
 */
export const audioDirectory = (): Directory =>
  new Directory(Paths.document, Platform.OS === "ios" ? "ExpoAudio" : "Audio");

/** An entry's id as part of a file name. It comes from the server, and must lead nowhere else. */
const filePart = (entryId: string): string => (/^[\da-f-]{1,64}$/i.test(entryId) ? entryId : "-");

/** The capture file of an entry. The recorder is told to use the entry id as the file name. */
export const captureFile = (entryId: string): File =>
  new File(audioDirectory(), `${filePart(entryId)}.aac`);

/** Where the server's stored copies are kept for playing. */
export const cacheDirectory = (): Directory => new Directory(Paths.document, "AudioCache");
export const cachedFile = (entryId: string): File =>
  new File(cacheDirectory(), `${filePart(entryId)}.m4a`);
/** Where one is downloaded to: a broken download never looks like a finished one. */
export const partialFile = (entryId: string): File =>
  new File(cacheDirectory(), `${filePart(entryId)}.part`);

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** SHA-256 of a file as lower-case hex, computed natively. */
export async function sha256OfFile(file: File): Promise<string> {
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, await file.bytes());
  return Array.from(new Uint8Array(digest), (b) => HEX[b]).join("");
}

let modeSet: Promise<void> | undefined;
/**
 * The one audio mode of the app, set by whoever needs audio first. Recording and playing
 * both set it, so it has to be the same whole mode: the microphone, in the background too,
 * and playback that goes on with the screen off.
 *
 * Once a launch is enough on Android, and more does harm: each time expo-audio also turns the
 * loudspeaker on, which up to Android 10 is the running phone call's too.
 */
export function setDiaryAudioMode(): Promise<void> {
  if (Platform.OS === "android" && modeSet !== undefined) return modeSet;
  const setting = setAudioModeAsync({
    // iOS refuses recording or background audio unless the ring/silent switch is ignored.
    playsInSilentMode: true,
    allowsRecording: true,
    allowsBackgroundRecording: true,
    shouldPlayInBackground: true,
    interruptionMode: "doNotMix",
  });
  modeSet = setting;
  setting.catch(() => {
    modeSet = undefined;
  });
  return setting;
}
