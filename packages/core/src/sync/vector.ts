// Types for a sync conformance vector. The format is defined by
// spec/sync/vectors.schema.json; keep the two, and the Rust runner's model, in step.

export type Cursor = { since: number; epoch: string | null };

export type AudioStatus = "awaiting_upload" | "processing" | "ready" | "failed";

export type Entry = {
  id: string;
  pinnedAt: string;
  pinnedTz: string;
  recordedAt: string;
  recordedTz: string;
  title: string | null;
  note: string | null;
  /** Normalized tag names, in the order the user gave them. */
  tags: string[];
  deletedAt: string | null;
  audioStatus: AudioStatus;
  /** 0 = the server has never confirmed this entry. */
  version: number;
};

export type Tag = { name: string; displayName: string; color: string | null };

export type OutboxItem = {
  mutationId: string;
  op: "put" | "delete" | "restore";
  entryId: string;
  fields?: Record<string, unknown>;
  tagsAdd?: string[];
  tagsRemove?: string[];
  /** Normalized names of all the entry's tags in their order, when that is to change. */
  tagsOrder?: string[];
  /** true once sent at least once; the item is then never changed, only retried. */
  sent: boolean;
  /** true when the server refused the item as invalid; kept and reported, never retried by itself. */
  parked?: boolean;
};

export type AudioFile = {
  entryId: string;
  sha256: string;
  durationMs: number;
  /** conflict: the server refused this recording; the file is kept for good and never sent again. */
  state: "pending" | "uploaded" | "conflict";
};

export type LocalState = {
  /** The user this state belongs to. An engine keeps one state per user. */
  user: string;
  auth: "signedIn" | "signedOut" | "passwordChangeRequired" | "outdated";
  cursor: Cursor;
  entries: Entry[];
  tags: Tag[];
  outbox: OutboxItem[];
  audio: AudioFile[];
};

export type Expect = {
  auth?: LocalState["auth"];
  cursor?: Cursor;
  /** Partial entries; the set of ids must match exactly. */
  entries?: (Partial<Entry> & { id: string })[];
  tags?: Tag[];
  outbox?: OutboxItem[];
  audio?: AudioFile[];
};

export type NewEntry = Pick<Entry, "id" | "pinnedAt" | "pinnedTz" | "recordedAt" | "recordedTz"> & {
  title?: string;
  note?: string;
  tags?: string[];
};

export type LocalAction =
  | { action: "createEntry"; entry: NewEntry }
  | {
      action: "editEntry";
      id: string;
      fields?: Record<string, unknown>;
      tagsAdd?: string[];
      tagsRemove?: string[];
      /** Those first and in this order; tags of the entry not named follow as they stood. */
      tagsOrder?: string[];
    }
  | { action: "deleteEntry" | "restoreEntry"; id: string }
  | { action: "audioRecorded"; entryId: string; sha256: string; durationMs: number }
  | { action: "signIn"; user: string }
  /** The user asks for what the server refused (parked changes, conflicts) to be sent again. */
  | { action: "resendRefused" };

export type NetworkAction = "push" | "pull" | "uploadAudio" | "sync";

export type ServerRule = { on: string } & (
  { reply: { status: number; body?: unknown } } | { fail: "network"; serverApplied?: boolean }
);

export type ExpectedRequest = {
  request: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
};

export type NetworkStep = {
  action: NetworkAction;
  server: ServerRule[];
  requests: ExpectedRequest[];
  before?: [number, number][];
};

export type Step = (LocalAction | NetworkStep) & { expect?: Expect };

export type SyncVector = {
  name: string;
  description: string;
  clock: string;
  mutationIds: string[];
  initial: LocalState;
  steps: Step[];
};

export function isNetworkStep(step: Step): step is NetworkStep & { expect?: Expect } {
  return ["push", "pull", "uploadAudio", "sync"].includes(step.action);
}
