import { describe, expect, it } from "vitest";
import { noteLines } from "./note-lines";

describe("the note on a card", () => {
  it("shows more lines on a taller card", () => {
    const short = noteLines({ height: 64, hasTagLine: false, hasState: false });
    const tall = noteLines({ height: 160, hasTagLine: false, hasState: false });
    expect(short).toBe(1);
    expect(tall).toBe(7);
  });

  it("gives a line to the tags, and one to the state in the corner, but never hides the note", () => {
    expect(noteLines({ height: 160, hasTagLine: true, hasState: false })).toBe(6);
    expect(noteLines({ height: 160, hasTagLine: true, hasState: true })).toBe(5);
    expect(noteLines({ height: 40, hasTagLine: true, hasState: true })).toBe(1);
  });
});
