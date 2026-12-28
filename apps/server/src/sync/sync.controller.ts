import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { parseSettings, SettingsSchema } from "../account/settings.js";
import { AllowReadOnly, Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { ApiError, ApiErrors } from "../common/api-error.js";
import { DB, readMeta, type Db } from "../db/database.js";
import { changes } from "../db/schema.js";
import { EntriesRepo, toTag } from "../entries/entries.repo.js";
import { EntrySchema, TagSchema } from "../entries/entries.schemas.js";
import { UsersRepo } from "../users/users.repo.js";

const seq = z.int().meta({ description: "Position in the change log." });

const EntryUpsert = z
  .object({ kind: z.literal("entry.upsert"), seq, data: EntrySchema })
  .meta({ id: "EntryUpsertChangeDto" });
const EntryDelete = z.object({ kind: z.literal("entry.delete"), seq, id: z.string() }).meta({
  id: "EntryDeleteChangeDto",
  description: "The entry was purged. Remove it and its local audio.",
});
const TagUpsert = z
  .object({ kind: z.literal("tag.upsert"), seq, data: TagSchema })
  .meta({ id: "TagUpsertChangeDto" });
const TagDelete = z
  .object({ kind: z.literal("tag.delete"), seq, name: z.string() })
  .meta({ id: "TagDeleteChangeDto" });
const SettingsUpsert = z
  .object({
    kind: z.literal("settings.upsert"),
    seq,
    data: z.object({ displayName: z.string(), settings: SettingsSchema }),
  })
  .meta({ id: "SettingsUpsertChangeDto" });

const ref = (name: string): string => `#/components/schemas/${name}`;
/** zod emits `oneOf` without the OpenAPI discriminator; the contract names it so a generator can decode by `kind`. */
const Change = z
  .discriminatedUnion("kind", [EntryUpsert, EntryDelete, TagUpsert, TagDelete, SettingsUpsert])
  .meta({
    discriminator: {
      propertyName: "kind",
      mapping: {
        "entry.upsert": ref("EntryUpsertChangeDto"),
        "entry.delete": ref("EntryDeleteChangeDto"),
        "tag.upsert": ref("TagUpsertChangeDto"),
        "tag.delete": ref("TagDeleteChangeDto"),
        "settings.upsert": ref("SettingsUpsertChangeDto"),
      },
    },
  });
type Change = z.infer<typeof Change>;

const ChangesPage = z
  .object({
    epoch: z
      .string()
      .meta({ description: "Send it back on the next pull. A different epoch means: resync." }),
    changes: z.array(Change),
    nextSince: z.int().meta({ description: "Send as `since` on the next pull." }),
    hasMore: z.boolean(),
  })
  .meta({ id: "ChangesPageDto" });
type ChangesPage = z.infer<typeof ChangesPage>;

const PullQuery = z.strictObject({
  since: z.coerce.number().int().min(0),
  epoch: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(500),
});

@ApiTags("sync")
@Controller("sync")
@Authed()
export class SyncController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly entries: EntriesRepo,
    private readonly users: UsersRepo,
  ) {}

  @Get("changes")
  @AllowReadOnly()
  @ApiOperation({
    operationId: "pullChanges",
    summary:
      "The caller's changes after `since`, as current snapshots. 409 sync.resync means: pull again from 0 with details.epoch.",
  })
  @ApiOkResponse({ standardSchema: ChangesPage })
  @ApiErrors(409)
  pull(
    @Auth() auth: AuthContext,
    @Query({ schema: PullQuery }) query: z.infer<typeof PullQuery>,
  ): ChangesPage {
    // One read transaction: the log scan and every snapshot see the same database state.
    return this.db.transaction((tx) => {
      const epoch = readMeta(tx, "sync_epoch") ?? "";
      const resync = (): ApiError =>
        new ApiError(
          409,
          "sync.resync",
          "Sync state is stale. Pull again from 0 with the new epoch.",
          { epoch },
        );
      // A cursor without an epoch, or with another server's epoch, cannot be trusted.
      if (query.epoch !== undefined ? query.epoch !== epoch : query.since > 0) throw resync();
      // Beyond the end of the whole log (not just this user's part): the log was restored
      // from an older backup.
      const last =
        tx.get<{ seq: number } | undefined>(
          sql`select seq from sqlite_sequence where name = 'changes'`,
        )?.seq ?? 0;
      if (query.since > last) throw resync();

      const rows = tx
        .select({ seq: changes.seq, entity: changes.entity, entityId: changes.entityId })
        .from(changes)
        .where(and(eq(changes.userId, auth.userId), gt(changes.seq, query.since)))
        .orderBy(asc(changes.seq))
        .limit(query.limit + 1)
        .all();
      const hasMore = rows.length > query.limit;
      const page = rows.slice(0, query.limit);

      // Collapse: one item per entity, at that entity's highest seq in the page.
      const latest = new Map<string, (typeof page)[number]>();
      for (const row of page) latest.set(`${row.entity}:${row.entityId}`, row);
      const collapsed = [...latest.values()].sort((a, b) => a.seq - b.seq);

      const entryIds = collapsed.filter((r) => r.entity === "entry").map((r) => r.entityId);
      const { entries: snapshots, purged } = this.entries.snapshots(auth.userId, entryIds, tx);
      // Items describe the state now, not the logged operation: an entry purged since its
      // upsert was logged is a delete; so is a tag whose row is gone.
      const items = collapsed.map((row): Change => {
        if (row.entity === "entry") {
          const data = snapshots.get(row.entityId);
          return data === undefined || purged.has(row.entityId)
            ? { kind: "entry.delete", seq: row.seq, id: row.entityId }
            : { kind: "entry.upsert", seq: row.seq, data };
        }
        if (row.entity === "tag") {
          const tag = this.entries.tag(auth.userId, row.entityId, tx);
          return tag === undefined
            ? { kind: "tag.delete", seq: row.seq, name: row.entityId }
            : { kind: "tag.upsert", seq: row.seq, data: toTag(tag) };
        }
        const user = this.users.byId(auth.userId, tx);
        return {
          kind: "settings.upsert",
          seq: row.seq,
          data: {
            displayName: user?.displayName ?? "",
            settings: parseSettings(user?.settings ?? "{}"),
          },
        };
      });

      return { epoch, changes: items, nextSince: page.at(-1)?.seq ?? query.since, hasMore };
    });
  }
}
