import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts", "test/**/*.spec.ts"],
    typecheck: { enabled: true, include: ["test/**/*.spec.ts"] },
  },
});
