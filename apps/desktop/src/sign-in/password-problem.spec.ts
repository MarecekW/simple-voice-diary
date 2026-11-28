import { describe, expect, it } from "vitest";

import { passwordProblem, signInProblem } from "./password-problem";

describe("what a refused sign-in or password says", () => {
  it("tells a wrong temporary password from a wrong own one", () => {
    expect(passwordProblem("auth.invalid_credentials", true)).toBe("password.wrongCurrent");
    expect(passwordProblem("auth.invalid_credentials", false)).toBe("password.wrong");
    expect(passwordProblem("anything else", false)).toBe("errors.generic");
  });

  it("reads an invalid request as a short password only when making the first account", () => {
    expect(signInProblem("request.invalid", true)).toBe("password.tooShort");
    expect(signInProblem("request.invalid", false)).toBe("signIn.wrong");
    expect(signInProblem("setup.done", true)).toBe("setup.taken");
  });
});
