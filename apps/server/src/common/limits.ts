/** Size limits clients need to know. Sent in `GET /auth/me` so no client hard-codes them. */
export const LIMITS = {
  // A name is a few words: it has one line on the diary. A note can be long.
  titleMaxLength: 80,
  noteMaxLength: 20000,
  tagMaxLength: 30,
  tagsPerEntry: 30,
} as const;
