// The phone's own settings and secrets: the keychain on iOS, the Keystore on Android.
// Every item is written readable while the phone is locked, since a recording can end and
// sync can run then (iOS's default refuses every write until it is unlocked), and never
// restored onto another device from a backup, as Android keeps it.
import * as SecureStore from "expo-secure-store";

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const getItem = (key: string): string | null => SecureStore.getItem(key, OPTIONS);
export const setItem = (key: string, value: string): void => {
  SecureStore.setItem(key, value, OPTIONS);
};
export const deleteItemAsync = (key: string): Promise<void> =>
  SecureStore.deleteItemAsync(key, OPTIONS);
