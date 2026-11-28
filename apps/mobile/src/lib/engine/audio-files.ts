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

/** The capture file of an entry. The recorder is told to use the entry id as the file name. */
export const captureFile = (entryId: string): File => new File(audioDirectory(), `${entryId}.aac`);

/** Where the server's stored copies are kept for playing. */
export const cacheDirectory = (): Directory => new Directory(Paths.document, "AudioCache");
export const cachedFile = (entryId: string): File => new File(cacheDirectory(), `${entryId}.m4a`);

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** SHA-256 of a file as lower-case hex, computed natively. */
export async function sha256OfFile(file: File): Promise<string> {
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, await file.bytes());
  return Array.from(new Uint8Array(digest), (b) => HEX[b]).join("");
}

/**
 * The one audio mode of the app, set by whoever needs audio first. Recording and playing
 * both set it, so it has to be the same whole mode: the microphone, in the background too,
 * and playback that goes on with the screen off.
 */
export const setDiaryAudioMode = (): Promise<void> =>
  setAudioModeAsync({
    // iOS refuses recording or background audio unless the ring/silent switch is ignored.
    playsInSilentMode: true,
    allowsRecording: true,
    allowsBackgroundRecording: true,
    shouldPlayInBackground: true,
    interruptionMode: "doNotMix",
  });
