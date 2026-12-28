/** Trims and removes a trailing slash; adds https:// when no scheme was typed. */
export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (trimmed === "") return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export const isPlainHttp = (url: string): boolean => /^http:\/\//i.test(url.trim());
