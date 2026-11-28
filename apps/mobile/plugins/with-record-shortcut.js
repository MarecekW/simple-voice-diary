// A config plugin that adds one static launcher shortcut, "Record": a long
// press on the app's icon offers it, and a phone's side-key shortcut can be set to it.
// It opens the same link as the widget, which starts a locked recording.
//
// Why a plugin of our own and not a package: the one package for shortcuts
// (expo-quick-actions) is not published for this Expo SDK, and its shortcuts only exist
// after the app has run once. A static shortcut is two small XML entries.
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
} = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const LABEL = "shortcut_record";

/** @type {import("expo/config-plugins").ConfigPlugin<{ label: string; uri: string }>} */
module.exports = function withRecordShortcut(config, { label, uri }) {
  config = withStringsXml(config, (c) => {
    c.modResults = AndroidConfig.Strings.setStringItem(
      [{ $: { name: LABEL, translatable: "false" }, _: label }],
      c.modResults,
    );
    return c;
  });

  config = withDangerousMod(config, [
    "android",
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "shortcuts.xml"),
        `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <shortcut
    android:shortcutId="record"
    android:enabled="true"
    android:icon="@mipmap/ic_launcher"
    android:shortcutShortLabel="@string/${LABEL}"
    android:shortcutLongLabel="@string/${LABEL}">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${c.android?.package}"
      android:data="${uri}" />
  </shortcut>
</shortcuts>
`,
      );
      return c;
    },
  ]);

  return withAndroidManifest(config, (c) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
    const meta = (activity["meta-data"] ??= []);
    if (!meta.some((m) => m.$["android:name"] === "android.app.shortcuts"))
      meta.push({
        $: { "android:name": "android.app.shortcuts", "android:resource": "@xml/shortcuts" },
      });
    return c;
  });
};
