import base from "@repo/eslint-config/base";

export default [
  ...base,
  { ignores: ["drizzle/**"] },
  {
    files: ["**/*.ts"],
    rules: {
      // Nest resolves constructor parameters from emitted type metadata, so an injected
      // class must stay a value import. A type-only import would compile and then fail at boot.
      "@typescript-eslint/consistent-type-imports": "off",
      // Nest modules are classes with only decorators.
      "@typescript-eslint/no-extraneous-class": "off",
    },
  },
];
