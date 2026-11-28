import { describe, expect, it } from "vitest";
import { pickLanguage, resources } from "./resources";

describe("pickLanguage", () => {
  it("falls back to English for languages we do not ship", () => {
    expect(pickLanguage(["sk-SK", "cs"])).toBe("en");
    expect(pickLanguage([])).toBe("en");
  });

  it("matches a regional variant to its base language", () => {
    expect(pickLanguage(["en-GB"])).toBe("en");
  });
});

describe("English catalog", () => {
  it("has the app's name and plural forms", () => {
    expect(resources.en.translation.app.name).toBe("Simple Voice Diary");
    expect(resources.en.translation.sync.files).toContain("plural");
  });
});
