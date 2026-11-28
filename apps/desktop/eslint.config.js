import i18next from "eslint-plugin-i18next";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

import base from "@repo/eslint-config/base";

export default [
  ...base,
  { ignores: ["src-tauri/**", "dist/**"] },
  // The development scripts run in Node.
  { files: ["scripts/**"], languageOptions: { globals: globals.node } },
  reactHooks.configs.flat.recommended,
  // No hard-coded UI strings: text and the attributes a user reads come from the catalog.
  {
    files: ["src/**/*.tsx"],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": [
        "error",
        {
          mode: "jsx-only",
          "jsx-attributes": { include: ["aria-label", "placeholder", "title", "alt", "label"] },
        },
      ],
    },
  },
];
