import { NativeModule, requireNativeModule } from "expo";
import { Platform } from "react-native";

declare class PhoneCalls extends NativeModule<{ answered: () => void }> {
  /** iOS only. */
  ignoreRinging(ignore: boolean): void;
}

const native = requireNativeModule<PhoneCalls>("PhoneCalls");

/**
 * For as long as a recording runs: a call that only rings leaves it alone, one that is picked
 * up ends it. Android says so through `answered`. iOS interrupts the recorder itself, and is
 * only asked not to do it for the ringing. Returns what to call when the recording is over.
 */
export function watchCalls(answered: () => void): () => void {
  if (Platform.OS === "android") {
    const watching = native.addListener("answered", answered);
    return () => watching.remove();
  }
  const ignoreRinging = (ignore: boolean): void => {
    try {
      native.ignoreRinging(ignore);
    } catch {
      // A preference: without it a ringing call ends the recording, which is saved.
    }
  };
  ignoreRinging(true);
  return () => ignoreRinging(false);
}
