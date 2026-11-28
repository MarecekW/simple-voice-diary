import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { and, count, eq, isNull, sum } from "drizzle-orm";
import { z } from "zod";
import { AdminOnly, Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { Username } from "../auth/auth.schemas.js";
import { hashPassword } from "../auth/password.js";
import { ApiError, ApiErrors } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { Ids } from "../common/ids.js";
import { Uuid } from "../common/validation.js";
import { DB, type Db } from "../db/database.js";
import { devices, entries } from "../db/schema.js";
import { DevicesRepo } from "../devices/devices.repo.js";
import { UsersRepo, type UserRow } from "./users.repo.js";

const UserSummary = z
  .object({
    id: z.string(),
    username: z.string(),
    displayName: z.string(),
    role: z.enum(["admin", "member"]),
    disabled: z.boolean(),
    mustChangePassword: z.boolean(),
    createdAt: z.string(),
    // Counts and sizes only: an admin can never see what a diary contains.
    entryCount: z.int(),
    storageBytes: z.int(),
    deviceCount: z.int(),
  })
  .meta({ id: "UserSummaryDto" });
type UserSummary = z.infer<typeof UserSummary>;

const UserList = z.object({ users: z.array(UserSummary) }).meta({ id: "UserListDto" });

const CreateUser = z
  .strictObject({
    username: Username,
    displayName: z.string().trim().min(1).max(80),
    role: z.enum(["admin", "member"]).optional(),
  })
  .meta({ id: "CreateUserDto" });

const UpdateUser = z
  .strictObject({
    displayName: z.string().trim().min(1).max(80),
    role: z.enum(["admin", "member"]),
    disabled: z.boolean(),
    resetPassword: z
      .literal(true)
      .meta({ description: "Sets a new temporary password and signs the user out everywhere." }),
  })
  .partial()
  .meta({ id: "UpdateUserDto" });

const UserResult = z
  .object({
    user: UserSummary,
    temporaryPassword: z
      .string()
      .optional()
      .meta({ description: "Shown once. The user must change it at first sign-in." }),
  })
  .meta({ id: "UserResultDto" });
type UserResult = z.infer<typeof UserResult>;

@ApiTags("users")
@Controller("users")
@Authed()
@AdminOnly()
export class UsersController {
  private readonly logger = new Logger("Users");
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly users: UsersRepo,
    private readonly devicesRepo: DevicesRepo,
    private readonly clock: Clock,
    private readonly ids: Ids,
  ) {}

  @Get()
  @ApiOperation({
    operationId: "listUsers",
    summary: "All accounts with counts and storage. Admin only.",
  })
  @ApiOkResponse({ standardSchema: UserList })
  list(): z.infer<typeof UserList> {
    return { users: this.users.all().map((u) => this.summary(u)) };
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    operationId: "createUser",
    summary: "Create an account with a temporary password.",
  })
  @ApiOkResponse({ standardSchema: UserResult })
  @ApiErrors(409)
  async create(
    @Auth() auth: AuthContext,
    @Body({ schema: CreateUser }) body: z.infer<typeof CreateUser>,
  ): Promise<UserResult> {
    const temporaryPassword = this.ids.temporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const now = this.clock.iso();
    const id = this.ids.uuid();
    this.db.transaction(
      (tx) => {
        if (this.users.byUsername(body.username, tx) !== undefined) {
          throw new ApiError(409, "users.username_taken", "That username is already in use.");
        }
        this.users.insert(tx, {
          id,
          username: body.username,
          displayName: body.displayName,
          passwordHash,
          mustChangePassword: true,
          role: body.role ?? "member",
          createdAt: now,
          updatedAt: now,
        });
      },
      { behavior: "immediate" },
    );
    this.logger.log(
      { event: "users.created", actorId: auth.userId, targetId: id, role: body.role ?? "member" },
      "User created",
    );
    return { user: this.summary(this.require(id)), temporaryPassword };
  }

  @Patch(":id")
  @ApiOperation({
    operationId: "updateUser",
    summary: "Change the name or role, disable or enable, or reset the password.",
  })
  @ApiOkResponse({ standardSchema: UserResult })
  @ApiErrors(404, 409)
  async update(
    @Auth() auth: AuthContext,
    @Param("id", { schema: Uuid }) id: string,
    @Body({ schema: UpdateUser }) body: z.infer<typeof UpdateUser>,
  ): Promise<UserResult> {
    this.require(id);
    const temporaryPassword =
      body.resetPassword === true ? this.ids.temporaryPassword() : undefined;
    const passwordHash =
      temporaryPassword === undefined ? undefined : await hashPassword(temporaryPassword);
    const now = this.clock.iso();
    this.db.transaction(
      (tx) => {
        const user = this.users.byId(id, tx);
        if (user === undefined) throw new ApiError(404, "not_found", "No such user.");
        const role = body.role ?? user.role;
        const disabledAt =
          body.disabled === undefined
            ? user.disabledAt
            : body.disabled
              ? (user.disabledAt ?? now)
              : null;
        // Counted inside the transaction, so two admins cannot demote each other at once.
        const wasEnabledAdmin = user.role === "admin" && user.disabledAt === null;
        const staysEnabledAdmin = role === "admin" && disabledAt === null;
        if (wasEnabledAdmin && !staysEnabledAdmin && this.users.countEnabledAdmins(tx) <= 1) {
          throw new ApiError(
            409,
            "users.last_admin",
            "The last admin cannot be demoted or disabled.",
          );
        }
        this.users.update(tx, id, {
          ...(body.displayName === undefined ? {} : { displayName: body.displayName }),
          role,
          disabledAt,
          updatedAt: now,
          ...(passwordHash === undefined ? {} : { passwordHash, mustChangePassword: true }),
        });
        // A reset signs the user out everywhere: a device then gets 401, which every client
        // handles and which keeps unsynced data, instead of a 403 in the middle of a sync.
        if (passwordHash !== undefined) this.devicesRepo.revokeAll(tx, id, now);
      },
      { behavior: "immediate" },
    );
    this.logger.log(
      {
        event: "users.updated",
        actorId: auth.userId,
        targetId: id,
        role: body.role,
        disabled: body.disabled,
        renamed: body.displayName !== undefined,
        passwordReset: passwordHash !== undefined,
      },
      "User updated",
    );
    return {
      user: this.summary(this.require(id)),
      ...(temporaryPassword === undefined ? {} : { temporaryPassword }),
    };
  }

  private require(id: string): UserRow {
    const user = this.users.byId(id);
    if (user === undefined) throw new ApiError(404, "not_found", "No such user.");
    return user;
  }

  private summary(u: UserRow): UserSummary {
    const stats = this.db
      .select({ n: count(), bytes: sum(entries.audioSize) })
      .from(entries)
      .where(and(eq(entries.userId, u.id), isNull(entries.purgedAt)))
      .get();
    const deviceCount =
      this.db
        .select({ n: count() })
        .from(devices)
        .where(and(eq(devices.userId, u.id), isNull(devices.revokedAt)))
        .get()?.n ?? 0;
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      disabled: u.disabledAt !== null,
      mustChangePassword: u.mustChangePassword,
      createdAt: u.createdAt,
      entryCount: stats?.n ?? 0,
      storageBytes: Number(stats?.bytes ?? 0),
      deviceCount,
    };
  }
}
