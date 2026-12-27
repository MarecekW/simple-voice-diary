import { cardHeight } from "@repo/core";
import { describe, expect, it } from "vitest";
import { cardHeightFor, noteLines } from "./card-room";

describe("the note on a card", () => {
  const plain = { hasTagLine: false, hasState: false, textScale: 1 };
  it("shows more lines on a taller card", () => {
    expect(noteLines({ ...plain, height: 64 })).toBe(1);
    expect(noteLines({ ...plain, height: 160 })).toBe(7);
  });

  it("gives a line to the tags, and one to the state in the corner, but never hides the note", () => {
    expect(noteLines({ ...plain, height: 160, hasTagLine: true })).toBe(6);
    expect(noteLines({ ...plain, height: 160, hasTagLine: true, hasState: true })).toBe(5);
    expect(noteLines({ ...plain, height: 40, hasTagLine: true, hasState: true })).toBe(1);
  });

  it("shows fewer lines when the system's text is larger", () => {
    expect(noteLines({ ...plain, height: 160, textScale: 2 })).toBe(3);
  });
});

describe("the height of a card", () => {
  const full = { hasTagLine: true, hasNote: true, textScale: 1 };
  it("follows the recording's length", () => {
    expect(cardHeightFor(60_000, full)).toBe(cardHeight(60_000));
  });

  it("leaves room for the name, the tags and a line of the note of a short one", () => {
    expect(cardHeightFor(1000, full)).toBe(80);
    expect(cardHeightFor(1000, { ...full, textScale: 1.5 })).toBe(108);
    expect(cardHeightFor(0, { hasTagLine: false, hasNote: false, textScale: 1 })).toBe(
      cardHeight(0),
    );
  });
});
