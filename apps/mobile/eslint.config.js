// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const i18next = require("eslint-plugin-i18next");
const { typeChecked } = require("@repo/eslint-config/base");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", "android/*", "ios/*", ".expo/*"] },
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  typeChecked,
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "expo-router",
              importNames: ["router"],
              // Android makes the screen anew when the text size changes, and the old one, going
              // after the new one has come, unbinds the shared router: the next use of it throws.
              message: "Use useRouter() in the component.",
            },
          ],
        },
      ],
      // i18next's documented setup is `i18n.use(...)` on the default export.
      "import/no-named-as-default-member": "off",
      // Gesture Handler deprecates `Gesture.Pan()` in favour of hooks; the app's pan gestures
      // still build with it.
      "@typescript-eslint/no-deprecated": [
        "error",
        {
          allow: [
            {
              from: "package",
              package: "react-native-gesture-handler",
              name: ["Gesture", "Pan"],
            },
          ],
        },
      ],
    },
  },
  // No hard-coded UI strings. Text and string attributes in JSX (labels,
  // placeholders, accessibility text) must come from the i18n catalog. Strings passed to
  // functions such as Alert.alert are not covered by this rule and are caught in review.
  {
    files: ["src/**/*.tsx"],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": [
        "error",
        {
          mode: "jsx-only",
          // Only the attributes a user reads or hears. Layout and behaviour props are not text.
          "jsx-attributes": {
            include: [
              "accessibilityLabel",
              "accessibilityHint",
              "placeholder",
              "title",
              "label",
              "alt",
              "intro",
              "error",
            ],
          },
        },
      ],
    },
  },
]);
