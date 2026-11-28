// The app's few kinds of touch feedback, named for what they mean.
// One place, so the same thing feels the same everywhere.
import * as Haptics from "expo-haptics";

/** A small tick: a setting ticked, a key of a menu pressed, a target lit under the finger. */
export const tick = (): void => void Haptics.selectionAsync();
/** Something took hold: an entry lifted by a hold, the display's keys rising. */
export const grip = (): void => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
/** The microphone is on. */
export const thump = (): void => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
/** Done and kept. */
export const done = (): void =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
/** Thrown away. */
export const gone = (): void =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
/** Asked for and not to be had: it comes with the toast that says what failed. */
export const refused = (): void =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
