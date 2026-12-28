import { Body, Controller, Get, HttpCode, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { type Request } from "express";
import { z } from "zod";
import { SettingsPatchSchema } from "../account/settings.js";
import { ApiErrors } from "../common/api-error.js";
import { isVersion } from "../common/version-compare.js";
import {
  AllowPasswordChangePending,
  AllowReadOnly,
  Auth,
  Public,
  type AuthContext,
} from "./auth.context.js";
import { Authed } from "./auth.decorators.js";
import {
  ChangePasswordSchema,
  LoginSchema,
  MeSchema,
  RegisterSchema,
  SessionSchema,
  SetupStatusSchema,
  type Me,
  type Session,
} from "./auth.schemas.js";
import { AuthService } from "./auth.service.js";

/** The client's version from its header, for the device list. A missing one is recorded as 0.0.0. */
const versionOf = (req: Request): string => {
  const header = req.headers["x-client-version"];
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && isVersion(value) ? value : "0.0.0";
};

@ApiTags("setup")
@Controller("setup")
export class SetupController {
  constructor(private readonly auth: AuthService) {}

  @Get("status")
  @Public()
  @ApiOperation({
    operationId: "getSetupStatus",
    summary: "Whether the first account still has to be created.",
  })
  @ApiOkResponse({ standardSchema: SetupStatusSchema })
  status(): z.infer<typeof SetupStatusSchema> {
    return { needsSetup: this.auth.needsSetup() };
  }

  @Post("register")
  @Public()
  @UseGuards(ThrottlerGuard)
  @HttpCode(200)
  @ApiOperation({
    operationId: "register",
    summary: "Create the first account (the admin). Only while there are no users.",
  })
  @ApiOkResponse({ standardSchema: SessionSchema })
  @ApiErrors(400, 409, 429)
  register(
    @Body({ schema: RegisterSchema }) body: z.infer<typeof RegisterSchema>,
    @Req() req: Request,
  ): Promise<Session> {
    return this.auth.register(body, versionOf(req));
  }
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("login")
  @Public()
  @UseGuards(ThrottlerGuard)
  @HttpCode(200)
  @ApiOperation({ operationId: "login", summary: "Sign a device in. Returns its token." })
  @ApiOkResponse({ standardSchema: SessionSchema })
  @ApiErrors(400, 401, 429)
  login(
    @Body({ schema: LoginSchema }) body: z.infer<typeof LoginSchema>,
    @Req() req: Request,
  ): Promise<Session> {
    return this.auth.login(body, versionOf(req));
  }

  @Post("logout")
  @Authed()
  @AllowPasswordChangePending()
  @AllowReadOnly()
  @HttpCode(204)
  @ApiOperation({ operationId: "logout", summary: "Sign this device out (revokes its token)." })
  @ApiResponse({ status: 204 })
  logout(@Auth() auth: AuthContext): void {
    this.auth.logout(auth);
  }

  @Get("me")
  @Authed()
  @AllowPasswordChangePending()
  @ApiOperation({
    operationId: "getMe",
    summary: "The signed-in user, their settings, this device and server limits.",
  })
  @ApiOkResponse({ standardSchema: MeSchema })
  me(@Auth() auth: AuthContext): Me {
    return this.auth.me(auth);
  }

  @Post("change-password")
  @Authed()
  @AllowPasswordChangePending()
  @UseGuards(ThrottlerGuard)
  @HttpCode(204)
  @ApiOperation({ operationId: "changePassword" })
  @ApiResponse({ status: 204 })
  @ApiErrors(429)
  async changePassword(
    @Auth() auth: AuthContext,
    @Body({ schema: ChangePasswordSchema }) body: z.infer<typeof ChangePasswordSchema>,
  ): Promise<void> {
    await this.auth.changePassword(auth, body.currentPassword, body.newPassword);
  }
}

@ApiTags("me")
@Controller("me")
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Patch("settings")
  @Authed()
  @ApiOperation({
    operationId: "updateSettings",
    summary: "Change settings or the display name. Online only; last write wins per key.",
  })
  @ApiOkResponse({ standardSchema: MeSchema })
  updateSettings(
    @Auth() auth: AuthContext,
    @Body({ schema: SettingsPatchSchema }) body: z.infer<typeof SettingsPatchSchema>,
  ): Me {
    return this.auth.updateSettings(auth, body);
  }
}
