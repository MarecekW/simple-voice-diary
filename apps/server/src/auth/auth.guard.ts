import { Inject, Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { compareVersions, isVersion } from "../common/version-compare.js";
import { DB, minClientVersion, type Db } from "../db/database.js";
import {
  ADMIN_ONLY,
  ALLOW_PASSWORD_CHANGE_PENDING,
  ALLOW_READ_ONLY,
  PUBLIC,
  type AuthedRequest,
} from "./auth.context.js";
import { AuthService } from "./auth.service.js";

type Req = AuthedRequest & { headers: Record<string, string | string[] | undefined> };

/**
 * Runs on every route. Unless the route is @Public, the request must carry a supported
 * client version and a valid device token; disabled users and revoked devices are rejected
 * on every request. A read-only device reaches only the routes marked @AllowReadOnly.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly clock: Clock,
    @Inject(DB) private readonly db: Db,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC, targets) === true)
      return true;

    const req = context.switchToHttp().getRequest<Req>();
    const version = header(req, "x-client-version");
    if (version === undefined || !isVersion(version)) {
      throw new ApiError(
        400,
        "client.version_required",
        "Send your version in the X-Client-Version header (x.y.z).",
      );
    }
    const minimum = minClientVersion(this.db);
    if (compareVersions(version, minimum) < 0) {
      throw new ApiError(
        426,
        "client.outdated",
        "This app is too old for the server. Please update.",
        { minClientVersion: minimum },
      );
    }

    const token = /^Bearer (.+)$/.exec(header(req, "authorization") ?? "")?.[1];
    const session = token === undefined ? undefined : this.auth.authenticate(token);
    if (session === undefined) throw new ApiError(401, "auth.required", "Sign in to continue.");
    req.auth = session.context;

    // Not on every request: once a minute is enough for "last seen".
    if (this.clock.now().getTime() - new Date(session.lastSeenAt).getTime() > 60_000) {
      this.auth.touchDevice(session.context.deviceId, version);
    }

    if (
      session.context.readOnly &&
      this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_READ_ONLY, targets) !== true
    ) {
      throw new ApiError(403, "auth.read_only", "This device is signed in to read only.");
    }
    if (
      session.mustChangePassword &&
      this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOW_PASSWORD_CHANGE_PENDING,
        targets,
      ) !== true
    ) {
      throw new ApiError(
        403,
        "auth.password_change_required",
        "Change your temporary password first.",
      );
    }
    if (
      this.reflector.getAllAndOverride<boolean | undefined>(ADMIN_ONLY, targets) === true &&
      session.context.role !== "admin"
    ) {
      throw new ApiError(403, "auth.forbidden", "Only an admin can do this.");
    }
    return true;
  }
}

function header(req: Req, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
