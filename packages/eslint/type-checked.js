// Type-aware rules for TypeScript files. Every .ts file a workspace lints must
// be in its tsconfig's "include", tool configs at the root too.
import tseslint from "typescript-eslint";

export const typeChecked = tseslint.config({
  files: ["**/*.ts", "**/*.tsx"],
  extends: [...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked],
  languageOptions: {
    parserOptions: {
      projectService: true,
    },
  },
  rules: {
    "@typescript-eslint/consistent-type-imports": [
      "error",
      { prefer: "type-imports", fixStyle: "separate-type-imports" },
    ],
    "@typescript-eslint/no-non-null-assertion": "error",
    "@typescript-eslint/no-unused-vars": [
      "error",
      { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
    ],
    // An async handler on a JSX prop is fine: React ignores what it returns.
    "@typescript-eslint/no-misused-promises": [
      "error",
      { checksVoidReturn: { attributes: false } },
    ],
    "@typescript-eslint/no-unnecessary-condition": ["error", { allowConstantLoopConditions: true }],
    // `onPress={() => setOpen(true)}` is plain React; returning a void call elsewhere is still caught.
    "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
    // Numbers in messages and paths read as they should.
    "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    // The codebase writes object types with `type`; switching to `interface` buys nothing.
    "@typescript-eslint/consistent-type-definitions": "off",
    // `async` is how a stand-in or an interface method returns a promise; dropping it
    // would turn a throw into a synchronous one.
    "@typescript-eslint/require-await": "off",
    // `row === undefined || row.purgedAt !== null` names both cases; `row?.purgedAt !== null`
    // hides the missing one.
    "@typescript-eslint/prefer-optional-chain": "off",
    // A database driver's `get<Row>()` names the row the caller expects; that is its API.
    "@typescript-eslint/no-unnecessary-type-parameters": "off",
    // Taking a key out of a typed Partial is how a pending change is dropped.
    "@typescript-eslint/no-dynamic-delete": "off",
    // Contradicts no-non-null-assertion: it asks for the `!` that rule forbids.
    "@typescript-eslint/non-nullable-type-assertion-style": "off",
  },
});
