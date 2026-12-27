import { describe, expect, it } from "vitest";

import type { Entry } from "../sync/vector";
import {
  foundQueue,
  hitsIn,
  isSearching,
  NO_SEARCH,
  noteFrom,
  searchEntries,
  searchLabel,
  tagCounts,
  tagsLike,
  toggleField,
  toggleTag,
} from "./search";

const entry = (id: string, pinnedAt: string, over: Partial<Entry> = {}): Entry => ({
  id,
  pinnedAt,
  pinnedTz: "Europe/Bratislava",
  recordedAt: pinnedAt,
  recordedTz: "Europe/Bratislava",
  title: null,
  note: null,
  tags: [],
  deletedAt: null,
  audioStatus: "ready",
  version: 1,
  ...over,
});

const now = Date.parse("2026-12-27T12:00:00.000Z");
const diary = [
  entry("run", "2026-12-21T06:00:00.000Z", {
    title: "Intervals",
    note: "Dark and cold",
    tags: ["workout", "morning"],
  }),
  entry("food", "2026-12-27T08:00:00.000Z", { title: "Raňajky na balkóne", tags: ["morning"] }),
  entry("gym", "2026-12-23T18:00:00.000Z", { title: "Gym", note: "Squats", tags: ["workout"] }),
  entry("gone", "2026-12-22T18:00:00.000Z", {
    title: "Gym",
    tags: ["workout"],
    deletedAt: "2026-12-23T00:00:00.000Z",
  }),
  entry("plan", "2026-12-30T18:00:00.000Z", { title: "Gym again", tags: ["workout"] }),
];
const ids = (found: Entry[]) => found.map((e) => e.id);
const search = (over: Partial<typeof NO_SEARCH>) =>
  ids(searchEntries(diary, { ...NO_SEARCH, ...over }));

describe("searchEntries", () => {
  it("asks for every tag, and never finds a deleted entry", () => {
    expect(search({ tags: ["workout"] })).toEqual(["run", "gym", "plan"]);
    expect(search({ tags: ["workout", "morning"] })).toEqual(["run"]);
    expect(search({ tags: ["work"] })).toEqual([]);
  });
  it("does not mind capitals and accents, either way round", () => {
    expect(search({ text: "ranajky" })).toEqual(["food"]);
    expect(search({ text: " RAŇAJKY " })).toEqual(["food"]);
    expect(search({ text: "gým" })).toEqual(["gym", "plan"]);
    const lodka = [entry("boat", "2026-12-20T08:00:00.000Z", { title: "Łódka" })];
    expect(ids(searchEntries(lodka, { ...NO_SEARCH, text: "lodka" }))).toEqual(["boat"]);
  });
  it("asks for every word, wherever each one stands", () => {
    expect(search({ text: "cold intervals" })).toEqual(["run"]);
    expect(search({ text: "cold gym" })).toEqual([]);
  });
  it("looks only where it was told to", () => {
    expect(search({ text: "squats", inNote: false })).toEqual([]);
    expect(search({ text: "gym", inName: false })).toEqual([]);
    expect(search({ text: "squats", tags: ["workout"] })).toEqual(["gym"]);
  });
  it("finds everything that is not deleted when nothing is asked for", () => {
    expect(search({ text: "  " })).toHaveLength(4);
    expect(isSearching({ ...NO_SEARCH, text: "  " })).toBe(false);
    expect(isSearching({ ...NO_SEARCH, tags: ["work"] })).toBe(true);
  });
});

describe("the query", () => {
  it("keeps at least one place to look in", () => {
    const nameOnly = toggleField(NO_SEARCH, "inNote");
    expect(nameOnly.inNote).toBe(false);
    expect(toggleField(nameOnly, "inName")).toBe(nameOnly);
  });
  it("adds a tag and takes it off again", () => {
    const one = toggleTag(NO_SEARCH, "walk");
    expect(one.tags).toEqual(["walk"]);
    expect(toggleTag(one, "walk").tags).toEqual([]);
  });
});

describe("searchLabel", () => {
  it("names the tags as they are written, then the text", () => {
    const query = { ...NO_SEARCH, tags: ["workout", "walk"], text: " river " };
    expect(searchLabel(query, (name) => name.toUpperCase())).toBe('WORKOUT + WALK + "river"');
    expect(searchLabel(NO_SEARCH, (name) => name)).toBe("");
  });
});

describe("tagCounts", () => {
  it("says what asking for one more tag would leave", () => {
    const found = searchEntries(diary, { ...NO_SEARCH, tags: ["workout"] });
    expect(Object.fromEntries(tagCounts(found))).toEqual({ workout: 3, morning: 1 });
  });
});

describe("foundQueue", () => {
  const found = searchEntries(diary, { ...NO_SEARCH, tags: ["workout"] });
  it("plays the oldest first, and leaves out what is pinned to the future", () => {
    expect(foundQueue(found, now)).toEqual(["run", "gym"]);
  });
  it("goes on from the entry asked for", () => {
    expect(foundQueue(found, now, "gym")).toEqual(["gym"]);
    expect(foundQueue(found, now, "food")).toEqual([]);
    expect(foundQueue(found, now, "plan")).toEqual([]);
  });
  it("keeps a day together after travelling, as the list does", () => {
    // Late on the 20th in New York is already the 21st in Bratislava.
    const travel = [
      entry("bratislava", "2026-12-21T02:00:00.000Z"),
      entry("newYork", "2026-12-21T03:00:00.000Z", { pinnedTz: "America/New_York" }),
    ];
    expect(foundQueue(travel, now)).toEqual(["newYork", "bratislava"]);
  });
});

describe("hitsIn", () => {
  const marked = (text: string, query: string) =>
    hitsIn(text, query).map(([from, to]) => text.slice(from, to));
  it("marks the original letters, accents and all", () => {
    expect(marked("Dobré raňajky", "ranaj")).toEqual(["raňaj"]);
    expect(marked("Dobré raňajky".normalize("NFD"), "ranaj")).toEqual(["raňaj".normalize("NFD")]);
    expect(marked("🎙️ Gym 🎙️ gym", "gym")).toEqual(["Gym", "gym"]);
  });
  it("marks whole letters when one is typed as two, or one of its parts is", () => {
    expect(marked("Große Łódź", "gross lodz")).toEqual(["Große Łódź".slice(0, 4), "Łódź"]);
    expect(marked("한국", "하")).toEqual(["한"]);
  });
  it("joins hits that overlap and marks nothing for nothing", () => {
    expect(marked("walking", "walk alking")).toEqual(["walking"]);
    expect(hitsIn("walking", " ")).toEqual([]);
  });
});

describe("noteFrom", () => {
  it("starts a note near a hit that would be out of sight", () => {
    const note = "Nothing much happened until late in the evening when the river rose";
    expect(noteFrom(note, "river")).toBe("…when the river rose");
    expect(noteFrom(note, "much")).toBe(note);
    expect(noteFrom(note, "")).toBe(note);
  });
  it("starts in the middle of a word that is too long, and after a new line", () => {
    const link = `https://example.com/${"a".repeat(60)}river`;
    expect(noteFrom(link, "river")).toBe(`…${"a".repeat(10)}river`);
    const lines = `${"One line. ".repeat(4)}\nThen\nthe river rose`;
    expect(noteFrom(lines, "river")).toMatch(/^….{0,20}[\s\S]*the river rose$/u);
    expect(noteFrom(lines, "river").length).toBeLessThan(45);
  });
});

describe("tagsLike", () => {
  it("finds a tag by any part of its name, whatever its accents and capitals", () => {
    const tags = ["Raňajky", "walk", "Morning"].map((displayName) => ({ displayName }));
    expect(tagsLike(tags, " ranaj").map((tag) => tag.displayName)).toEqual(["Raňajky"]);
    expect(tagsLike(tags, "")).toHaveLength(3);
  });
});
