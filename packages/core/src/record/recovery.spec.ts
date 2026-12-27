import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  planRecovery,
  type CaptureFileInfo,
  type CaptureMarker,
  type RecoveryStep,
} from "./recovery";

const file = fileURLToPath(new URL("../../../../spec/rules/recovery.json", import.meta.url));
const { owner, cases } = JSON.parse(readFileSync(file, "utf8")) as {
  owner: string;
  cases: {
    name: string;
    files?: CaptureFileInfo[];
    markers?: CaptureMarker[];
    entries?: Record<string, string>;
    audioIds?: string[];
    busy?: string[];
    expected: RecoveryStep[];
  }[];
};

describe("planRecovery (spec/rules/recovery.json)", () => {
  it.each(cases)("$name", (c) => {
    expect(
      planRecovery({
        files: c.files ?? [],
        markers: c.markers ?? [],
        owner,
        entries: new Map(Object.entries(c.entries ?? {})),
        audioIds: new Set(c.audioIds),
        busy: new Set(c.busy),
      }),
    ).toEqual(c.expected);
  });
});
