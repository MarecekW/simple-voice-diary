import { Body, Controller, HttpCode, Inject, Logger, Post } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { ApiError, ApiErrors } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { LIMITS } from "../common/limits.js";
import { DB, type Db, type Tx } from "../db/database.js";
import { ChangeLog } from "../sync/change-log.js";
import { EntriesRepo, toTag } from "./entries.repo.js";
import { TagInput, TagSchema, type Tag } from "./entries.schemas.js";
import { normalizeTagName, tagDisplayName } from "./tag-names.js";

// The tag name travels in the body, never in the path: a "/" in a name would break
// behind some reverse proxies. An existing tag is found by any name it has: stored names are
// not checked again, so one holding a control character stays renamable and deletable. A new
// name gets the same check as a tag typed on an entry.
const TagName = z
  .string()
  .max(LIMITS.tagMaxLength * 2)
  .refine((v) => {
    const n = normalizeTagName(v);
    return n.length > 0 && n.length <= LIMITS.tagMaxLength;
  }, `A tag is 1–${LIMITS.tagMaxLength} characters`);

/** Tag colors are names from the design tokens, so every client draws the same color. */
export const TagColor = z.enum([
  // pale: dark text on them
  "sage",
  "sky",
  "lavender",
  "peach",
  "sand",
  // strong: light text on them
  "forest",
  "ocean",
  "violet",
  "rust",
  "gold",
]);

const SetColor = z
  .strictObject({ name: TagName, color: TagColor.nullable() })
  .meta({ id: "SetTagColorDto" });
const Rename = z.strictObject({ from: TagName, to: TagInput }).meta({ id: "RenameTagDto" });
const DeleteTag = z.strictObject({ name: TagName }).meta({ id: "DeleteTagDto" });

/**
 * Tag operations that touch many entries. They are online-only: clients do not queue
 * them, so they need no mutation id.
 */
@ApiTags("tags")
@Controller("tags")
@Authed()
export class TagsController {
  private readonly logger = new Logger("Tags");

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly repo: EntriesRepo,
    private readonly changes: ChangeLog,
    private readonly clock: Clock,
  ) {}

  @Post("color")
  @HttpCode(200)
  @ApiOperation({ operationId: "setTagColor" })
  @ApiOkResponse({ standardSchema: TagSchema })
  @ApiErrors(404)
  setColor(
    @Auth() auth: AuthContext,
    @Body({ schema: SetColor }) body: z.infer<typeof SetColor>,
  ): Tag {
    const name = normalizeTagName(body.name);
    const { result, changed } = this.db.transaction(
      (tx) => {
        const tag = this.requireTag(tx, auth.userId, name);
        const changed = tag.color !== body.color;
        if (changed) {
          this.repo.upsertTag(tx, { ...tag, color: body.color, updatedAt: this.clock.iso() });
          this.changes.record(tx, auth.userId, "tag", name);
        }
        return { result: toTag({ ...tag, color: body.color }), changed };
      },
      { behavior: "immediate" },
    );
    // Logged once committed, so the log never tells of a change that was rolled back.
    if (changed)
      this.logger.log(
        { event: "tags.color_changed", userId: auth.userId, color: body.color },
        "Tag color changed",
      );
    return result;
  }

  @Post("rename")
  @HttpCode(200)
  @ApiOperation({
    operationId: "renameTag",
    summary: "Rename a tag on every entry. Renaming into an existing tag merges the two.",
  })
  @ApiOkResponse({ standardSchema: TagSchema })
  @ApiErrors(404)
  rename(@Auth() auth: AuthContext, @Body({ schema: Rename }) body: z.infer<typeof Rename>): Tag {
    const from = normalizeTagName(body.from);
    const to = normalizeTagName(body.to);
    const now = this.clock.iso();
    let outcome: { merged: boolean; entries: number } | undefined;
    const result = this.db.transaction(
      (tx) => {
        const source = this.requireTag(tx, auth.userId, from);
        if (from === to) {
          // Same identity: only the display form changes ("walk" → "Walk").
          const renamed = { ...source, name: tagDisplayName(body.to), updatedAt: now };
          if (renamed.name !== source.name) {
            this.repo.upsertTag(tx, renamed);
            this.changes.record(tx, auth.userId, "tag", from);
            outcome = { merged: false, entries: 0 };
          }
          return toTag(renamed);
        }
        const target = this.repo.tag(auth.userId, to, tx);
        // On a merge the existing target keeps its own display name and color.
        const result = target ?? {
          userId: auth.userId,
          nameNorm: to,
          name: tagDisplayName(body.to),
          color: source.color,
          updatedAt: now,
        };
        if (target === undefined) this.repo.upsertTag(tx, result);
        const tagged = this.repo.entryIdsWithTag(auth.userId, from, tx);
        for (const entryId of tagged) {
          // The new name stands where the old one did; of two merged, where the first one was.
          const names = this.repo.tagNames(auth.userId, entryId, tx);
          this.repo.removeTag(tx, auth.userId, entryId, from);
          this.repo.addTag(tx, auth.userId, entryId, to);
          const renamed = new Set(names.map((name) => (name === from ? to : name)));
          this.repo.placeTags(tx, auth.userId, entryId, [...renamed]);
          this.touchEntry(tx, auth.userId, entryId, now);
        }
        outcome = { merged: target !== undefined, entries: tagged.length };
        this.repo.deleteTag(tx, auth.userId, from);
        this.changes.record(tx, auth.userId, "tag", from);
        this.changes.record(tx, auth.userId, "tag", to);
        return toTag(result);
      },
      { behavior: "immediate" },
    );
    if (outcome !== undefined)
      this.logger.log({ event: "tags.renamed", userId: auth.userId, ...outcome }, "Tag renamed");
    return result;
  }

  @Post("delete")
  @HttpCode(204)
  @ApiOperation({ operationId: "deleteTag", summary: "Remove a tag from every entry." })
  @ApiResponse({ status: 204 })
  @ApiErrors(404)
  delete(
    @Auth() auth: AuthContext,
    @Body({ schema: DeleteTag }) body: z.infer<typeof DeleteTag>,
  ): void {
    const name = normalizeTagName(body.name);
    const now = this.clock.iso();
    let entries = 0;
    this.db.transaction(
      (tx) => {
        this.requireTag(tx, auth.userId, name);
        const tagged = this.repo.entryIdsWithTag(auth.userId, name, tx);
        for (const entryId of tagged) {
          this.repo.removeTag(tx, auth.userId, entryId, name);
          this.touchEntry(tx, auth.userId, entryId, now);
        }
        entries = tagged.length;
        this.repo.deleteTag(tx, auth.userId, name);
        this.changes.record(tx, auth.userId, "tag", name);
      },
      { behavior: "immediate" },
    );
    this.logger.log({ event: "tags.deleted", userId: auth.userId, entries }, "Tag deleted");
  }

  private requireTag(tx: Tx, userId: string, nameNorm: string) {
    const tag = this.repo.tag(userId, nameNorm, tx);
    if (tag === undefined) throw new ApiError(404, "not_found", "No such tag.");
    return tag;
  }

  private touchEntry(tx: Tx, userId: string, entryId: string, now: string): void {
    const row = this.repo.get(userId, entryId, tx);
    if (row === undefined) return;
    this.repo.update(tx, userId, entryId, { version: row.version + 1, updatedAt: now });
    this.changes.record(tx, userId, "entry", entryId);
  }
}
