// Shared ESLint flat config for TypeScript workspaces. Warnings fail the check
// because every workspace runs eslint with --max-warnings 0.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { typeChecked } from "./type-checked.js";

export { typeChecked };

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", ".turbo/**", "**/generated/**"] },
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  js.configs.recommended,
  ...typeChecked,
);
