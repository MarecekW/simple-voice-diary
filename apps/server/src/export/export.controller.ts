import { createReadStream, existsSync, statSync, type ReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Controller, Get, Inject, Logger, Res } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { and, asc, eq, isNull } from "drizzle-orm";
import { type Response } from "express";
import { ZipFile } from "yazl";
import { AudioStorage } from "../audio/storage.js";
import { Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { DB, type Db } from "../db/database.js";
import { entries, tags } from "../db/schema.js";
import { EntriesRepo, toTag } from "../entries/entries.repo.js";
import { type Entry } from "../entries/entries.schemas.js";
import { UsersRepo } from "../users/users.repo.js";
import { audioFileNames, localParts } from "./file-names.js";

function dayMarkdown(
  date: string,
  list: Entry[],
  files: Map<string, string>,
  tagNames: Map<string, string>,
): string {
  const lines = [`# ${date}`, ""];
  for (const e of list) {
    const { time } = localParts(e.pinnedAt, e.pinnedTz);
    lines.push(`## ${time}${e.title === null ? "" : ` · ${e.title}`}`, "");
    if (e.tags.length > 0)
      lines.push(`Tags: ${e.tags.map((t) => tagNames.get(t) ?? t).join(", ")}`, "");
    if (e.note !== null && e.note !== "") lines.push(e.note, "");
    const file = files.get(e.id);
    lines.push(
      file !== undefined && e.audioStatus === "ready"
        ? `Audio: [${file}](../${file})`
        : "Audio: not available",
      "",
    );
  }
  return lines.join("\n");
}

@ApiTags("export")
@Controller("export")
@Authed()
export class ExportController {
  private readonly logger = new Logger("Export");
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly repo: EntriesRepo,
    private readonly users: UsersRepo,
    private readonly storage: AudioStorage,
  ) {}

  @Get()
  @ApiOperation({
    operationId: "exportDiary",
    summary:
      "Everything in the caller's diary as a ZIP: audio files, entries.json and one Markdown file per day. The trash is left out.",
  })
  @ApiResponse({
    status: 200,
    content: { "application/zip": { schema: { type: "string", format: "binary" } } },
  })
  export(@Auth() auth: AuthContext, @Res() res: Response): void {
    // One read transaction: the list, the tags and the entry snapshots agree with each other.
    const { list, tagList, user } = this.db.transaction((tx) => {
      const ids = tx
        .select({ id: entries.id })
        .from(entries)
        .where(
          and(eq(entries.userId, auth.userId), isNull(entries.deletedAt), isNull(entries.purgedAt)),
        )
        .orderBy(asc(entries.pinnedAt), asc(entries.id))
        .all()
        .map((r) => r.id);
      const snapshots = this.repo.snapshots(auth.userId, ids, tx).entries;
      return {
        list: ids.map((id) => snapshots.get(id)).filter((e): e is Entry => e !== undefined),
        tagList: tx
          .select()
          .from(tags)
          .where(eq(tags.userId, auth.userId))
          .orderBy(asc(tags.nameNorm))
          .all()
          .map(toTag),
        user: this.users.byId(auth.userId, tx),
      };
    });

    const files = audioFileNames(list);
    const tagNames = new Map(tagList.map((t) => [t.name, t.displayName]));
    const zip = new ZipFile();
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="simple-voice-diary-export.zip"`);
    res.setHeader("Cache-Control", "private, no-store");
    // A file that cannot be read (it went away, or is not a file) ends the download with an
    // error instead of the process; a client that goes away stops the zip and its files.
    // yazl leaves the file it is reading open when its output is destroyed; every file is
    // opened here instead, and whatever is still open is closed when the download ends.
    let failed = false;
    const open = new Set<ReadStream>();
    const closeFiles = (): void => {
      for (const stream of open) stream.destroy();
      open.clear();
    };
    zip.on("error", (error: Error) => {
      failed = true;
      this.logger.error({ event: "export.failed", err: error }, "Export failed");
      closeFiles();
      res.destroy();
    });
    pipeline(zip.outputStream, res).then(
      () => this.logger.log({ event: "export.finished", entries: list.length }, "Export finished"),
      () => {
        closeFiles();
        if (!failed) this.logger.log({ event: "export.aborted" }, "Export aborted");
      },
    );

    const withFile = (e: Entry): boolean =>
      e.audioStatus === "ready" && existsSync(this.storage.stored(auth.userId, e.id));
    const manifest = {
      exportedBy: "Simple Voice Diary",
      user: { username: user?.username, displayName: user?.displayName },
      tags: tagList,
      entries: list.map((e) => ({ ...e, audioFile: withFile(e) ? files.get(e.id) : null })),
    };
    zip.addBuffer(Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`), "entries.json");

    const byDay = new Map<string, Entry[]>();
    for (const e of list) {
      const day = byDay.get(e.pinnedLocalDate);
      if (day === undefined) byDay.set(e.pinnedLocalDate, [e]);
      else day.push(e);
    }
    for (const [date, dayEntries] of byDay) {
      zip.addBuffer(Buffer.from(dayMarkdown(date, dayEntries, files, tagNames)), `days/${date}.md`);
    }
    // Audio is stored, not compressed: AAC does not shrink, and this keeps memory flat.
    for (const e of list) {
      const name = files.get(e.id);
      if (name !== undefined && withFile(e))
        zip.addReadStreamLazy(
          name,
          { compress: false, mtime: statSync(this.storage.stored(auth.userId, e.id)).mtime },
          (done) => {
            const stream = createReadStream(this.storage.stored(auth.userId, e.id));
            open.add(stream);
            stream.once("close", () => open.delete(stream));
            // yazl does not listen for a read error on a stream it is given.
            stream.once("error", (error) => zip.emit("error", error));
            done(null, stream);
          },
        );
    }
    zip.end();
  }
}
