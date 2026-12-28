/** Server release version and the API version it speaks. Bumped by the release process. */
export const SERVER_VERSION = "0.1.10";
/**
 * The oldest app this server accepts; older ones are answered 426 and say "Update needed".
 * Raised by `npm run version:bump -- <kind> --set-min` when a release changes what the apps
 * must understand; applied at every start.
 */
export const MIN_CLIENT_VERSION = "0.1.5";
export const API_VERSION = "v1";
