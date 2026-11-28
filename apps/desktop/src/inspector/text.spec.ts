import { describe, expect, it } from "vitest";

import { fitting, savedNote, savedTitle } from "./text";

describe("fitting", () => {
  it("leaves text within the limit alone", () => {
    expect(fitting("Walk", 80)).toBe("Walk");
  });

  it("counts as the server counts and never splits a character", () => {
    expect(fitting("ab😀", 3)).toBe("ab");
    expect(fitting("ab😀", 4)).toBe("ab😀");
  });
});

describe("savedTitle", () => {
  it("trims, and makes an empty name none", () => {
    expect(savedTitle("  Walk  ", 80)).toBe("Walk");
    expect(savedTitle("   ", 80)).toBeNull();
  });
});

describe("savedNote", () => {
  it("keeps a note as typed and makes one of only spaces none", () => {
    expect(savedNote("line one\nline two", 100)).toBe("line one\nline two");
    expect(savedNote(" \n ", 100)).toBeNull();
  });
});
