// The whole database. Timestamps are ISO-8601 UTC strings with milliseconds;
// booleans are 0/1 integers; JSON is stored as text.
import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/** Instance-level key/value facts: `instance_id`, `sync_epoch`, `min_client_version`. */
export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
  role: text("role", { enum: ["admin", "member"] }).notNull(),
  /** JSON object of per-user settings. Read and written only through the settings service. */
  settings: text("settings").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  disabledAt: text("disabled_at"),
});

export const devices = sqliteTable(
  "devices",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    platform: text("platform", { enum: ["android", "ios", "macos", "windows", "linux"] }).notNull(),
    clientVersion: text("client_version").notNull(),
    /** SHA-256 of the device token. The token itself is never stored. */
    tokenHash: text("token_hash").notNull().unique(),
    /** Chosen at sign-in and never changed: this device may only read. */
    readOnly: integer("read_only", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (t) => [index("devices_user").on(t.userId)],
);

export const entries = sqliteTable(
  "entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    pinnedAt: text("pinned_at").notNull(),
    pinnedTz: text("pinned_tz").notNull(),
    /** Derived from pinned_at + pinned_tz. Decides which day the entry belongs to. */
    pinnedLocalDate: text("pinned_local_date").notNull(),
    recordedAt: text("recorded_at").notNull(),
    recordedTz: text("recorded_tz").notNull(),
    title: text("title"),
    note: text("note"),
    audioStatus: text("audio_status", {
      enum: ["awaiting_upload", "processing", "ready", "failed"],
    })
      .notNull()
      .default("awaiting_upload"),
    audioDurationMs: integer("audio_duration_ms"),
    audioLoudnessLufs: real("audio_loudness_lufs"),
    audioSize: integer("audio_size"),
    audioSha256: text("audio_sha256"),
    /** Hash and client-reported duration of the accepted upload. */
    uploadSha256: text("upload_sha256"),
    uploadDurationMs: integer("upload_duration_ms"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    /** In the trash while set. */
    deletedAt: text("deleted_at"),
    /** Purged for good: a tombstone that keeps the id from ever being recreated. */
    purgedAt: text("purged_at"),
  },
  (t) => [
    index("entries_user_date").on(t.userId, t.pinnedLocalDate),
    index("entries_deleted").on(t.deletedAt),
  ],
);

/** A tag is identified by its normalized name within a user. No tag ids. */
export const tags = sqliteTable(
  "tags",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    nameNorm: text("name_norm").notNull(),
    /** Display form, from first use or the last rename. */
    name: text("name").notNull(),
    color: text("color"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.nameNorm] })],
);

export const entryTags = sqliteTable(
  "entry_tags",
  {
    entryId: text("entry_id")
      .notNull()
      .references(() => entries.id),
    userId: text("user_id").notNull(),
    nameNorm: text("name_norm").notNull(),
    /** Its place among the entry's tags; there may be gaps. */
    position: integer("position").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.entryId, t.nameNorm] }),
    index("entry_tags_user_name").on(t.userId, t.nameNorm),
  ],
);

/** Pushes that were applied, so a retry is a no-op. Pruned after 90 days. */
export const appliedMutations = sqliteTable(
  "applied_mutations",
  {
    userId: text("user_id").notNull(),
    mutationId: text("mutation_id").notNull(),
    /** What the mutation was applied to, so a reused id is noticed instead of silently ignored. */
    entryId: text("entry_id").notNull().default(""),
    op: text("op", { enum: ["put", "delete", "restore", ""] })
      .notNull()
      .default(""),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.mutationId] }),
    index("applied_mutations_created").on(t.createdAt),
  ],
);

/**
 * The sync log. One row per change to an entity. It records only THAT something changed;
 * what a client receives is the entity's state when it pulls. Written only by ChangeLog,
 * always in the same transaction as the change it describes.
 */
export const changes = sqliteTable(
  "changes",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    entity: text("entity", { enum: ["entry", "tag", "settings"] }).notNull(),
    /** Entry id, normalized tag name, or the user id for settings. */
    entityId: text("entity_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("changes_user_seq").on(t.userId, t.seq)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type", { enum: ["media", "purge"] }).notNull(),
    entryId: text("entry_id").notNull(),
    userId: text("user_id").notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed"] })
      .notNull()
      .default("queued"),
    attempts: integer("attempts").notNull().default(0),
    runAfter: text("run_after").notNull(),
    lockedAt: text("locked_at"),
    lastError: text("last_error"),
    /** JSON, job-specific (the media job's upload path and hash). */
    payload: text("payload").notNull().default("{}"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    // At most one live job of a type per entry, so retries never duplicate work.
    uniqueIndex("jobs_live_unique")
      .on(t.entryId, t.type)
      .where(sql`status in ('queued', 'running')`),
    index("jobs_claim").on(t.status, t.runAfter),
  ],
);
