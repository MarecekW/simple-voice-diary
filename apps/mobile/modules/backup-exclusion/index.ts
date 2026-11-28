import { requireNativeModule } from "expo";
import { Platform } from "react-native";

type BackupExclusion = { excludeDocuments(): boolean };

// iOS only: Android's backup is off for the whole app (`allowBackup: false`). Loaded when
// the app starts, so an iOS build without the module fails at once rather than leaving
// the diary in backups unnoticed.
const native =
  Platform.OS === "ios" ? requireNativeModule<BackupExclusion>("BackupExclusion") : undefined;

/**
 * Keeps everything the app stores (audio, the diary database) out of iCloud and computer
 * backups. Safe to call at every launch. Throws when the flag could not be set.
 */
export function excludeFromBackup(): void {
  if (native !== undefined && !native.excludeDocuments())
    throw new Error("the diary is not excluded from backups");
}
