// The API shapes most likely to break a client generator, written the way real endpoints are
// written: zod schemas on a controller. They are compiled into a throwaway Nest app whose
// OpenAPI output is committed as spec/api/contract-shapes.json, so both client generators
// (openapi-typescript for TypeScript, typify for Rust) are tested against what the server
// really emits.
import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { ApiBody, ApiConsumes, ApiHeader, ApiOkResponse, ApiOperation } from "@nestjs/swagger";
import { z } from "zod";
import { ApiErrors } from "../../src/common/api-error.js";

const ShapeAudio = z
  .object({
    // Integers must say so: a bare `number` becomes a float (f64 in the Rust types).
    durationMs: z.int().meta({ example: 61234 }),
    loudnessLufs: z.number().nullable().meta({ example: -18.4 }),
  })
  .meta({ id: "ShapeAudioDto" });

const ShapeEntry = z
  .object({
    id: z.uuid(),
    title: z.string().nullable(), // shape 1a: a nullable primitive
    note: z.string().optional(), // shape 1b: an optional field
    audio: ShapeAudio.nullable(), // shape 2: a nullable reference to another schema
    tags: z.array(z.string()),
  })
  .meta({ id: "ShapeEntryDto" });
type ShapeEntry = z.infer<typeof ShapeEntry>;

// Shape 3: the sync change item. One `kind` field selects the variant.
const EntryUpsert = z
  .object({ kind: z.literal("entry.upsert"), seq: z.int(), data: ShapeEntry })
  .meta({ id: "EntryUpsertChangeDto" });
const EntryDelete = z
  .object({ kind: z.literal("entry.delete"), seq: z.int(), id: z.uuid() })
  .meta({ id: "EntryDeleteChangeDto" });
const TagDelete = z
  .object({
    kind: z.literal("tag.delete"),
    seq: z.int(),
    name: z.string().meta({ description: "Normalized tag name." }),
  })
  .meta({ id: "TagDeleteChangeDto" });

/** zod emits `oneOf` without the OpenAPI `discriminator`; the contract names it so a generator can decode by `kind`. */
const ShapeChange = z.discriminatedUnion("kind", [EntryUpsert, EntryDelete, TagDelete]).meta({
  discriminator: {
    propertyName: "kind",
    mapping: {
      "entry.upsert": "#/components/schemas/EntryUpsertChangeDto",
      "entry.delete": "#/components/schemas/EntryDeleteChangeDto",
      "tag.delete": "#/components/schemas/TagDeleteChangeDto",
    },
  },
});

const ShapeChanges = z
  .object({
    epoch: z.string(),
    changes: z.array(ShapeChange),
    nextSince: z.int(),
    hasMore: z.boolean(),
  })
  .meta({ id: "ShapeChangesDto" });

// Shape 4: every error response is the real ErrorDto, `{ code, message, details? }`.

@Controller("shapes")
export class ShapesController {
  @Get("changes")
  @ApiOperation({ operationId: "getShapeChanges" })
  @ApiOkResponse({ standardSchema: ShapeChanges })
  @ApiErrors(409)
  changes(): z.infer<typeof ShapeChanges> {
    return { epoch: "e", changes: [], nextSince: 0, hasMore: false };
  }

  /** Shape 5: a raw audio body with custom headers. */
  @Put(":id/audio")
  @ApiOperation({ operationId: "putShapeAudio" })
  @ApiConsumes("audio/aac")
  @ApiBody({ schema: { type: "string", format: "binary" } })
  @ApiHeader({ name: "X-Content-SHA256", required: true })
  @ApiHeader({ name: "X-Duration-Ms", required: true, schema: { type: "integer" } })
  @ApiOkResponse({ standardSchema: ShapeEntry })
  @ApiErrors(422)
  // Headers are documented with @ApiHeader only. Adding a @Headers("name") parameter as well
  // makes @nestjs/swagger emit the header twice (once lower-cased), which breaks generators.
  upload(@Param("id") id: string, @Body() _body: unknown): ShapeEntry {
    return { id, title: null, audio: null, tags: [] };
  }
}
