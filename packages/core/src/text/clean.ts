// What the server refuses in a name, a tag or a note (control characters, bidirectional
// overrides and isolates), taken out before it is saved: pasted text often carries them
// unseen, and a change the server refuses would wait on the device for ever. The server's
// rules are in apps/server/src/entries/entries.schemas.ts; both apps use these functions.

/** Control characters and bidirectional overrides and isolates. */
const UNSAFE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
/** The same, but line breaks and tabs are kept. */
const UNSAFE_IN_NOTE = /[^\P{Cc}\n\t]|[\u202A-\u202E\u2066-\u2069]/gu;

/** A name or a tag: one line, nothing the server refuses. */
export function cleanLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(UNSAFE, "");
}

/** A note: Windows and old Mac line breaks become plain ones; nothing else the server refuses. */
export function cleanNote(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(UNSAFE_IN_NOTE, "");
}
