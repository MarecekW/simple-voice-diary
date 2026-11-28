// What to say when signing in or changing a password did not work, from the error's code.

/** The catalog key for a password that was not changed. */
export function passwordProblem(code: string, temporary: boolean): string {
  switch (code) {
    case "auth.invalid_credentials":
      return temporary ? "password.wrongCurrent" : "password.wrong";
    case "network":
      return "errors.network";
    case "request.invalid":
      return "password.tooShort";
    default:
      return "errors.generic";
  }
}

/** The catalog key for a sign-in, or the first account, that did not work. */
export function signInProblem(code: string, setup: boolean): string {
  switch (code) {
    case "auth.invalid_credentials":
      return "signIn.wrong";
    case "rate_limited":
      return "signIn.rateLimited";
    case "setup.done":
      return "setup.taken";
    case "request.invalid":
      return setup ? "password.tooShort" : "signIn.wrong";
    case "client.outdated":
      return "connect.outdated";
    case "network":
      return "errors.network";
    default:
      return "errors.generic";
  }
}
