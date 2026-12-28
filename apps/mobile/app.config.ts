import type { ConfigContext, ExpoConfig } from "expo/config";

import tokens from "../../packages/tokens/tokens.json";

/** The project's one version; written by scripts/version.mjs, never by hand. */
const VERSION = "0.1.10";
/** Higher for every later version, so an update installs over the one before (the same rule as `buildNumber` in scripts/version.mjs). */
const VERSION_CODE = VERSION.split(".")
  .map(Number)
  .reduce((code, part) => code * 100 + part, 0);

/**
 * A free Apple team claims every bundle ID it signs, and the real one must stay free for the
 * paid team that will publish the app. So builds signed by anyone else carry their own:
 * `dev` for developer installs, `sideload` for the .ipa others sign themselves. On Android a
 * build without the app's own key is `dev` (scripts/android.sh).
 */
const env = process.env as Record<string, string | undefined>;
const VARIANT = env.APP_VARIANT;
const IOS_SUFFIX = VARIANT === "dev" || VARIANT === "sideload" ? `.${VARIANT}` : "";
/** The Dev app answers to links of its own, so the real one's widget never opens it. */
const SCHEME = VARIANT === "dev" ? "simplevoicediary-dev" : "simplevoicediary";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: VARIANT === "dev" ? "Simple Voice Diary Dev" : "Simple Voice Diary",
  slug: "simple-voice-diary",
  scheme: SCHEME,
  version: VERSION,
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: `dev.simplevoicediary${IOS_SUFFIX}`,
    buildNumber: String(VERSION_CODE),
    // Never committed: apps/mobile/.env.local. Without it the build is unsigned.
    appleTeamId: env.APPLE_TEAM_ID,
    supportsTablet: true,
    requireFullScreen: true,
    infoPlist: {
      // Plain http:// servers, as on Android and the desktop app: most installs are on a private network.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: true },
      NSLocalNetworkUsageDescription: "Simple Voice Diary syncs with your diary server.",
      ITSAppUsesNonExemptEncryption: false,
    },
    privacyManifests: {
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
          NSPrivacyAccessedAPITypeReasons: ["CA92.1"],
        },
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp",
          NSPrivacyAccessedAPITypeReasons: ["C617.1"],
        },
        {
          // A recording is refused when the disk is nearly full.
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryDiskSpace",
          NSPrivacyAccessedAPITypeReasons: ["E174.1"],
        },
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategorySystemBootTime",
          NSPrivacyAccessedAPITypeReasons: ["35F9.1"],
        },
      ],
    },
  },
  android: {
    package: VARIANT === "dev" ? "dev.simplevoicediary.dev" : "dev.simplevoicediary",
    versionCode: VERSION_CODE,
    // The icons are drawn by scripts/make-icon.swift: the record key on the page colour.
    adaptiveIcon: {
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundColor: tokens.color.surface.light,
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
    // Diary audio must never go to Google Drive auto-backup.
    allowBackup: false,
    softwareKeyboardLayoutMode: "resize",
  },
  // No over-the-air updates: the app is updated by a release (and knip's Expo plugin reads
  // this to know expo-updates is not wanted).
  updates: { enabled: false },
  experiments: {
    tsconfigPaths: true,
    // Off: npm workspaces nest expo-router under apps/mobile, which breaks the typed-routes
    // generator.
    typedRoutes: false,
  },
  plugins: [
    "expo-router",
    "expo-localization",
    [
      "expo-audio",
      {
        // Recording and playback go on with the screen locked; setAudioModeAsync at run time
        // needs these too.
        enableBackgroundRecording: true,
        enableBackgroundPlayback: true,
        microphonePermission: "Simple Voice Diary records your voice notes.",
      },
    ],
    [
      "react-native-android-widget",
      {
        widgets: [
          {
            name: "Record",
            label: "Record",
            description: "Tap to start recording",
            // A horizontal bar: the counter at the left, the record key at the right.
            minWidth: "220dp",
            minHeight: "40dp",
            targetCellWidth: 3,
            targetCellHeight: 1,
            resizeMode: "horizontal|vertical",
          },
        ],
        // The counter's typeface, the deck's own.
        fonts: [
          "../../node_modules/@expo-google-fonts/geist-mono/500Medium/GeistMono_500Medium.ttf",
        ],
      },
    ],
    // The launcher shortcut "Record": the same link as the widget (plugins/with-record-shortcut.js).
    ["./plugins/with-record-shortcut", { label: "Record", uri: `${SCHEME}://record` }],
    // Release builds skip Android's lint pass over every library (plugins/with-android-lint-off.js).
    "./plugins/with-android-lint-off",
    "@react-native-community/datetimepicker",
    "expo-secure-store",
    "expo-sqlite",
    [
      "expo-font",
      {
        // Embedded at build time: nothing loads at run time, so the first screen never waits.
        fonts: [
          "../../node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf",
          "../../node_modules/@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf",
          "../../node_modules/@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf",
          "../../node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf",
          "../../node_modules/@expo-google-fonts/geist-mono/400Regular/GeistMono_400Regular.ttf",
          "../../node_modules/@expo-google-fonts/geist-mono/500Medium/GeistMono_500Medium.ttf",
        ],
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          // Plain http:// servers are allowed (most installs are on a private network
          // without TLS); the sign-in screen says so when one is used.
          usesCleartextTraffic: true,
          // Phones and the Apple-silicon emulator are arm64. Override per session with
          // ORG_GRADLE_PROJECT_reactNativeArchitectures=x86_64 for an x86 emulator.
          buildArchs: ["arm64-v8a"],
        },
      },
    ],
  ],
});
