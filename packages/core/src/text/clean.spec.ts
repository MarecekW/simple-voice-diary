import { describe, expect, it } from "vitest";
import { cleanLine, cleanNote } from "./clean";

describe("text the server would refuse", () => {
  it("takes control characters and bidirectional marks out of a name or a tag", () => {
    expect(cleanLine("\u2068Alex\u2069 says\u0007 hi")).toBe("Alex says hi");
    expect(cleanLine("two\nlines")).toBe("two lines");
    expect(cleanLine("Café 🎙️")).toBe("Café 🎙️");
  });

  it("keeps a note's line breaks and tabs, plain", () => {
    expect(cleanNote("one\r\ntwo\rthree\n\tfour\u202E")).toBe("one\ntwo\nthree\n\tfour");
  });
});
