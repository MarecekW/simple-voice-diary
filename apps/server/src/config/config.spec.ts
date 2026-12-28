import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("applies the documented defaults", () => {
    expect(loadConfig({})).toEqual({
      port: 8080,
      host: "0.0.0.0",
      dataDir: "/data",
      trustProxy: false,
      trashRetentionDays: 30,
      maxUploadMb: 200,
      maxRecordingSeconds: 8 * 60 * 60,
      logLevel: "log",
    });
  });

  it("rejects an invalid value and names the variable", () => {
    expect(() => loadConfig({ PORT: "not-a-number" })).toThrow(/PORT/);
  });

  it("treats an empty variable as not set, never as zero", () => {
    const config = loadConfig({ TRASH_RETENTION_DAYS: "", MAX_UPLOAD_MB: "  ", PORT: "" });
    expect(config.trashRetentionDays).toBe(30);
    expect(config.maxUploadMb).toBe(200);
    expect(config.port).toBe(8080);
  });

  it("parses TRUST_PROXY into what Express expects", () => {
    expect(loadConfig({ TRUST_PROXY: "1" }).trustProxy).toBe(1);
    expect(loadConfig({ TRUST_PROXY: "true" }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: "false" }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: "10.0.0.0/8, 127.0.0.1" }).trustProxy).toBe(
      "10.0.0.0/8, 127.0.0.1",
    );
  });
});
