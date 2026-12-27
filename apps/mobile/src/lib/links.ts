import Constants from "expo-constants";

/** The app's deep-link scheme (app.config.ts); the Dev app has one of its own. */
const scheme = Constants.expoConfig?.scheme ?? "simplevoicediary";

/** Opens the app straight into a locked recording (the widget and the launcher shortcut). */
export const RECORD_LINK = `${String(scheme)}://record`;
