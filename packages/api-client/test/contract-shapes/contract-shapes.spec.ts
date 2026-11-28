// The generated TypeScript types for the risky contract shapes must be usable
// without casts. Most of this file is checked by the compiler; the runtime assertions are
// there so the test runner reports it.
import { describe, expect, expectTypeOf, it } from "vitest";
import type { components, operations } from "./generated/schema";

type Entry = components["schemas"]["ShapeEntryDto"];
type Change = components["schemas"]["ShapeChangesDto"]["changes"][number];

describe("contract shapes in TypeScript", () => {
  it("types nullable and optional fields distinctly", () => {
    expectTypeOf<Entry["title"]>().toEqualTypeOf<string | null>();
    expectTypeOf<Entry["note"]>().toEqualTypeOf<string | undefined>();
    const entry: Entry = { id: "1", title: null, audio: null, tags: [] };
    expect(entry.note).toBeUndefined();
  });

  it("types a nullable reference as the referenced object or null", () => {
    const entry: Entry = {
      id: "1",
      title: "t",
      audio: { durationMs: 1000, loudnessLufs: null },
      tags: [],
    };
    // Narrowing by null check gives the referenced schema, with no cast.
    const ms: number = entry.audio === null ? 0 : entry.audio.durationMs;
    expect(ms).toBe(1000);
  });

  it("narrows the change union by `kind`", () => {
    const describeChange = (c: Change): string => {
      switch (c.kind) {
        case "entry.upsert":
          return `upsert ${c.data.id}`;
        case "entry.delete":
          return `delete ${c.id}`;
        case "tag.delete":
          return `untag ${c.name}`;
      }
    };
    expect(describeChange({ kind: "entry.delete", seq: 2, id: "x" })).toBe("delete x");
    expect(describeChange({ kind: "tag.delete", seq: 3, name: "ľubo" })).toBe("untag ľubo");
  });

  it("describes the raw audio upload with its headers and the error shape", () => {
    type Upload = operations["putShapeAudio"];
    expectTypeOf<Upload["parameters"]["header"]["X-Content-SHA256"]>().toEqualTypeOf<string>();
    expectTypeOf<Upload["parameters"]["header"]["X-Duration-Ms"]>().toEqualTypeOf<number>();
    expectTypeOf<Upload["requestBody"]["content"]["audio/aac"]>().toEqualTypeOf<string>();
    expectTypeOf<
      Upload["responses"][422]["content"]["application/json"]["code"]
    >().toEqualTypeOf<string>();
    expect(true).toBe(true);
  });
});
