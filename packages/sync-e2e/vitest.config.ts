import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// These tests run the real server in-process, so they need the same decorator-aware
// compilation as the server's own tests.
export default defineConfig({
  test: { environment: "node", include: ["test/**/*.spec.ts"], testTimeout: 30_000 },
  plugins: [
    swc.vite({
      module: { type: "es6" },
      jsc: {
        target: "es2023",
        parser: { syntax: "typescript", decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
});
