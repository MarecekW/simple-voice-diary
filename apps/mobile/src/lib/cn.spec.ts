import { describe, expect, it } from "vitest";

import { cn } from "./cn";

describe("cn", () => {
  it("keeps the text colour when a text size of the theme is added", () => {
    expect(cn("font-sans text-body text-ink", "text-title font-bold")).toBe(
      "font-sans text-ink text-title font-bold",
    );
  });
  it("lets a later colour replace an earlier one", () => {
    expect(cn("text-body text-ink", "text-muted")).toBe("text-body text-muted");
  });
});
