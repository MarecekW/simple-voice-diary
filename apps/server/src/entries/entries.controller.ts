import { Body, Controller, Delete, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { ApiErrors } from "../common/api-error.js";
import {
  EntryId,
  EntryResultSchema,
  MutationBodySchema,
  MutationQuerySchema,
  PutEntrySchema,
} from "./entries.schemas.js";
import { EntriesService } from "./entries.service.js";

type EntryResult = z.infer<typeof EntryResultSchema>;

@ApiTags("entries")
@Controller("entries")
@Authed()
export class EntriesController {
  constructor(private readonly entries: EntriesService) {}

  @Put(":id")
  @ApiOperation({
    operationId: "putEntry",
    summary:
      "Create or update an entry. Last write wins per field; tags are deltas; idempotent by mutationId.",
  })
  @ApiOkResponse({ standardSchema: EntryResultSchema })
  @ApiErrors(404, 409, 422)
  put(
    @Auth() auth: AuthContext,
    @Param("id", { schema: EntryId }) id: string,
    @Body({ schema: PutEntrySchema }) body: z.infer<typeof PutEntrySchema>,
  ): EntryResult {
    return { entry: this.entries.put(auth.userId, id, body) };
  }

  @Delete(":id")
  @ApiOperation({
    operationId: "deleteEntry",
    summary: "Move an entry to the trash. Idempotent by mutationId.",
  })
  @ApiOkResponse({ standardSchema: EntryResultSchema })
  @ApiErrors(404, 409, 422)
  delete(
    @Auth() auth: AuthContext,
    @Param("id", { schema: EntryId }) id: string,
    @Query({ schema: MutationQuerySchema }) query: z.infer<typeof MutationQuerySchema>,
  ): EntryResult {
    return { entry: this.entries.delete(auth.userId, id, query.mutationId) };
  }

  @Post(":id/restore")
  @HttpCode(200)
  @ApiOperation({
    operationId: "restoreEntry",
    summary: "Take an entry out of the trash. Idempotent by mutationId.",
  })
  @ApiOkResponse({ standardSchema: EntryResultSchema })
  @ApiErrors(404, 409, 422)
  restore(
    @Auth() auth: AuthContext,
    @Param("id", { schema: EntryId }) id: string,
    @Body({ schema: MutationBodySchema }) body: z.infer<typeof MutationBodySchema>,
  ): EntryResult {
    return { entry: this.entries.restore(auth.userId, id, body.mutationId) };
  }
}
