import path from "node:path";
import { defineConfig } from "vitest/config";

// Covers pure logic only: modules under src/lib that import neither `react-native` nor
// `expo-*`. React Native ships Flow-typed source that this toolchain cannot parse, so logic
// worth testing lives in a pure module and the component keeps the wiring.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts"],
  },
  resolve: {
    alias: [{ find: /^~\//, replacement: `${path.resolve(__dirname, "src")}/` }],
  },
});
