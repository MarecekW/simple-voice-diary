import { createParamDecorator, SetMetadata, type ExecutionContext } from "@nestjs/common";

/** Who is making the request. Set by AuthGuard on every authenticated request. */
export type AuthContext = {
  userId: string;
  deviceId: string;
  role: "admin" | "member";
  /** Whether this device signed in to read only. */
  readOnly: boolean;
};

export type AuthedRequest = { auth?: AuthContext };

export const PUBLIC = "auth:public";
export const ADMIN_ONLY = "auth:admin";
export const ALLOW_PASSWORD_CHANGE_PENDING = "auth:allow-pending";
export const ALLOW_READ_ONLY = "auth:allow-read-only";

/** No token needed (setup, login, health). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC, true);
/** Only admins. Everyone else gets 403. */
export const AdminOnly = (): MethodDecorator & ClassDecorator => SetMetadata(ADMIN_ONLY, true);
/** Still usable while the user must change their password. */
export const AllowPasswordChangePending = (): MethodDecorator =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_PENDING, true);
/** Open to a device signed in with `readOnly`. Every other route refuses it, a new one too. */
export const AllowReadOnly = (): MethodDecorator => SetMetadata(ALLOW_READ_ONLY, true);

/** Injects the caller. Every controller method that touches user data takes this. */
export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (auth === undefined) throw new Error("@Auth() used on a route without authentication");
  return auth;
});
