import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { memoryDriver } from "../../test/sqlite-driver";
import { createSyncEngine } from "./sync-engine";
import type { SyncVector } from "./vector";
import { runVector } from "./vector-runner";

const SPEC_DIR = fileURLToPath(new URL("../../../../spec/sync/", import.meta.url));
const DIR = `${SPEC_DIR}vectors/`;
const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort();
const vectors = files.map((f) => JSON.parse(readFileSync(DIR + f, "utf8")) as SyncVector);

// The list both runners agree on. A vector added to the folder must be added here too.
const REQUIRED = (
  JSON.parse(readFileSync(`${SPEC_DIR}vectors.index.json`, "utf8")) as { vectors: string[] }
).vectors;

describe("sync vectors", () => {
  const ajv = new Ajv2020({ allErrors: true });
  // eslint-disable-next-line @typescript-eslint/no-unsafe-call -- ajv-formats is CommonJS: under ESM its plugin is the import's `default`
  addFormats.default(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(`${SPEC_DIR}vectors.schema.json`, "utf8")));

  it("cover every case the index names", () => {
    expect(vectors.map((v) => v.name).sort()).toEqual([...REQUIRED].sort());
  });

  it.each(vectors.map((v, i) => [files[i], v] as const))("%s is valid", (file, vector) => {
    expect(validate(vector), JSON.stringify(validate.errors, null, 2)).toBe(true);
    expect(`${vector.name}.json`).toBe(file);
  });

  it.each(vectors.map((v) => [v.name, v] as const))("%s is self-consistent", (_name, vector) => {
    for (const step of vector.steps) {
      if (!("requests" in step)) continue;
      // Every scripted reply answers an expected request, and `before` indexes exist.
      const lines = step.requests.map((r) => r.request);
      for (const rule of step.server) expect(lines).toContain(rule.on);
      for (const pair of step.before ?? []) {
        for (const i of pair) expect(step.requests[i]).toBeDefined();
      }
    }
  });
});

describe("sync engine conformance", () => {
  for (const vector of vectors) {
    it(vector.name, async () => {
      // One in-memory database per user, as on a device.
      const databases = new Map<string, ReturnType<typeof memoryDriver>>();
      await runVector(vector, (deps) =>
        createSyncEngine({
          ...deps,
          openStore: (key) => {
            const existing = databases.get(key) ?? memoryDriver();
            databases.set(key, existing);
            return existing;
          },
        }),
      );
    });
  }
});
