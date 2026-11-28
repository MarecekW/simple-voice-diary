// A config plugin that skips Android's release-only "lint vital" pass.
// It runs lint over every library module on each release build, and the app has no
// hand-written native code of its own for it to find anything in. Writes
// `lint { checkReleaseBuilds false }` into android/app/build.gradle.
const { withAppBuildGradle } = require("expo/config-plugins");

const ANDROID_BLOCK_OPEN = /^android \{\n/m;

/** @type {import("expo/config-plugins").ConfigPlugin} */
module.exports = function withAndroidLintOff(config) {
  return withAppBuildGradle(config, (gradle) => {
    const { contents, language } = gradle.modResults;
    if (language !== "groovy") {
      throw new Error("with-android-lint-off: android/app/build.gradle is not Groovy");
    }
    if (contents.includes("checkReleaseBuilds")) {
      return gradle;
    }
    if (!ANDROID_BLOCK_OPEN.test(contents)) {
      throw new Error("with-android-lint-off: no `android {` block in android/app/build.gradle");
    }
    gradle.modResults.contents = contents.replace(
      ANDROID_BLOCK_OPEN,
      "android {\n    lint {\n        checkReleaseBuilds false\n    }\n",
    );
    return gradle;
  });
};
