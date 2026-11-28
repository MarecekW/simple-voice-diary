import { describe, expect, it } from "vitest";

import { appDownloadUrl, appUpdate, MIN_SERVER_VERSION, versionStanding } from "./release";

describe("versionStanding", () => {
  it("says nothing when the server runs this version, or has not said", () => {
    expect(versionStanding("0.4.0", "0.4.0")).toEqual({ kind: "current" });
    expect(versionStanding("", "0.4.0")).toEqual({ kind: "current" });
  });
  it("knows a newer app exists when the server is newer", () => {
    expect(versionStanding("0.5.0", "0.4.0")).toEqual({
      kind: "updateAvailable",
      version: "0.5.0",
    });
  });
  it("says the server is too old below the version this app needs", () => {
    const [major, minor] = MIN_SERVER_VERSION.split(".").map(Number);
    if (major === 0 && minor === 0) return;
    expect(versionStanding("0.0.1", "99.0.0")).toEqual({ kind: "serverTooOld" });
  });
  it("says nothing for an older server this app still works with", () => {
    expect(versionStanding(MIN_SERVER_VERSION, "99.0.0")).toEqual({ kind: "current" });
  });
});

describe("appDownloadUrl", () => {
  it("names the APK published with that version", () => {
    expect(appDownloadUrl("0.2.0")).toBe(
      "https://github.com/MarecekW/simple-voice-diary/releases/download/v0.2.0/SimpleVoiceDiary.apk",
    );
  });
});

describe("appUpdate", () => {
  it("is needed when the server refuses this app, whatever the versions", () => {
    expect(appUpdate("0.5.0", "0.4.0", true)).toEqual({ kind: "needed", version: "0.5.0" });
    expect(appUpdate("", "0.4.0", true)).toEqual({ kind: "needed", version: "" });
  });
  it("is available when the server is newer", () => {
    expect(appUpdate("0.5.0", "0.4.0", false)).toEqual({ kind: "available", version: "0.5.0" });
  });
  it("is nothing otherwise", () => {
    expect(appUpdate("0.4.0", "0.4.0", false)).toBeUndefined();
    expect(appUpdate("", "0.4.0", false)).toBeUndefined();
  });
});
