import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// Nest's dependency injection reads the type metadata that decorators emit. Vitest's
// default transform (esbuild) does not emit it, so tests are compiled with SWC instead.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts", "test/**/*.spec.ts"],
    // These tests run the real server, hash real passwords and start ffmpeg. On a machine
    // that is busy building everything else they need more than Vitest's five seconds.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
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
