import { Disk } from "../common/disk.js";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { parseSettings, type SettingsPatch } from "../account/settings.js";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { Ids, sha256 } from "../common/ids.js";
import { LIMITS } from "../common/limits.js";
import { CONFIG, type Config } from "../config/config.js";
import { DB, type Db, type DbOrTx } from "../db/database.js";
import { DevicesRepo } from "../devices/devices.repo.js";
import { ChangeLog } from "../sync/change-log.js";
import { UsersRepo, type UserRow } from "../users/users.repo.js";
import { type AuthContext } from "./auth.context.js";
import { type Me, type Session } from "./auth.schemas.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./password.js";

type DeviceInfo = {
  deviceName: string;
  platform: Me["device"]["platform"];
  readOnly?: boolean | undefined;
};

const setupDone = (): ApiError =>
  new ApiError(
    409,
    "setup.done",
    "This server already has an account. Ask its admin to create yours.",
  );

/** One answer for unknown user, wrong password and disabled account. */
const invalidCredentials = (): ApiError =>
  new ApiError(401, "auth.invalid_credentials", "Wrong username or password.");

@Injectable()
export class AuthService {
  private readonly logger = new Logger("Auth");
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly users: UsersRepo,
    private readonly devices: DevicesRepo,
    private readonly changes: ChangeLog,
    private readonly clock: Clock,
    private readonly ids: Ids,
    private readonly disk: Disk,
  ) {}

  needsSetup(): boolean {
    return this.users.count() === 0;
  }

  /** Creates the first account, which is the admin. Only possible while there are no users. */
  async register(
    input: { username: string; displayName: string; password: string } & DeviceInfo,
    clientVersion: string,
  ): Promise<Session> {
    // Checked before hashing too: the endpoint stays reachable for ever, and hashing is
    // the expensive part. The check inside the transaction settles a race.
    if (!this.needsSetup()) throw setupDone();
    // Hash before the transaction: better-sqlite3 transactions are synchronous.
    const passwordHash = await hashPassword(input.password);
    const now = this.clock.iso();
    const userId = this.ids.uuid();
    // IMMEDIATE takes the write lock up front, so two simultaneous first registrations
    // cannot both see zero users.
    const session = this.db.transaction(
      (tx) => {
        if (this.users.count(tx) > 0) throw setupDone();
        this.users.insert(tx, {
          id: userId,
          username: input.username,
          displayName: input.displayName,
          passwordHash,
          role: "admin",
          createdAt: now,
          updatedAt: now,
        });
        return this.createDevice(tx, userId, input, clientVersion);
      },
      { behavior: "immediate" },
    );
    this.logger.log(
      { event: "auth.registered", userId, deviceId: session.deviceId, platform: input.platform },
      "First account created",
    );
    return {
      token: session.token,
      me: this.me({ userId, deviceId: session.deviceId }),
    };
  }

  async login(
    input: { username: string; password: string } & DeviceInfo,
    clientVersion: string,
  ): Promise<Session> {
    const user = this.users.byUsername(input.username);
    // Always verify something, so an unknown username takes as long as a wrong password.
    const ok = await verifyPassword(input.password, user?.passwordHash ?? (await DUMMY_HASH));
    if (user === undefined || !ok || user.disabledAt !== null) {
      // The reason is for the operator only (the username is not logged).
      const reason = user === undefined ? "unknown_user" : !ok ? "wrong_password" : "disabled";
      this.logger.warn({ event: "auth.login_failed", reason, userId: user?.id }, "Sign-in refused");
      throw invalidCredentials();
    }
    const session = this.db.transaction(
      (tx) => {
        // Changed or disabled while the password was being verified: that signed out every
        // device there was, and this one would be left.
        const now = this.users.byId(user.id, tx);
        if (now?.passwordHash !== user.passwordHash || now.disabledAt !== null) {
          this.logger.warn(
            { event: "auth.login_failed", reason: "changed_meanwhile", userId: user.id },
            "Sign-in refused",
          );
          throw invalidCredentials();
        }
        return this.createDevice(tx, user.id, input, clientVersion);
      },
      { behavior: "immediate" },
    );
    this.logger.log(
      {
        event: "auth.login",
        userId: user.id,
        deviceId: session.deviceId,
        platform: input.platform,
        clientVersion,
        readOnly: input.readOnly ?? false,
      },
      "Signed in",
    );
    return {
      token: session.token,
      me: this.me({ userId: user.id, deviceId: session.deviceId }),
    };
  }

  private createDevice(
    tx: DbOrTx,
    userId: string,
    info: DeviceInfo,
    clientVersion: string,
  ): { token: string; deviceId: string } {
    const token = this.ids.token();
    const deviceId = this.ids.uuid();
    const now = this.clock.iso();
    this.devices.insert(tx, {
      id: deviceId,
      userId,
      name: info.deviceName,
      platform: info.platform,
      clientVersion,
      tokenHash: sha256(token),
      readOnly: info.readOnly ?? false,
      createdAt: now,
      lastSeenAt: now,
    });
    return { token, deviceId };
  }

  /** Resolves a token to its user and device, or undefined if it is not valid any more. */
  authenticate(token: string):
    | {
        context: AuthContext;
        mustChangePassword: boolean;
        lastSeenAt: string;
      }
    | undefined {
    const device = this.devices.byTokenHash(sha256(token));
    if (device === undefined || device.revokedAt !== null) return undefined;
    const user = this.users.byId(device.userId);
    if (user === undefined || user.disabledAt !== null) return undefined;
    return {
      context: {
        userId: user.id,
        deviceId: device.id,
        role: user.role,
        readOnly: device.readOnly,
      },
      mustChangePassword: user.mustChangePassword,
      lastSeenAt: device.lastSeenAt,
    };
  }

  touchDevice(deviceId: string, clientVersion: string): void {
    this.devices.touch(deviceId, this.clock.iso(), clientVersion);
  }

  logout(auth: AuthContext): void {
    this.devices.revoke(auth.userId, auth.deviceId, this.clock.iso());
    this.logger.log(
      { event: "auth.logout", userId: auth.userId, deviceId: auth.deviceId },
      "Signed out",
    );
  }

  async changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = this.requireUser(auth.userId);
    const refused = (): ApiError => {
      this.logger.warn(
        { event: "auth.password_change_refused", userId: auth.userId },
        "Password change refused: wrong current password",
      );
      return new ApiError(403, "auth.wrong_password", "The current password is wrong.");
    };
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw refused();
    }
    const passwordHash = await hashPassword(newPassword);
    const now = this.clock.iso();
    this.db.transaction(
      (tx) => {
        // Another change was first: the password given is the old one by now.
        if (this.users.byId(user.id, tx)?.passwordHash !== user.passwordHash) throw refused();
        this.users.update(tx, user.id, { passwordHash, mustChangePassword: false, updatedAt: now });
        // Whoever knew the old password (a lost phone, a shared laptop) is signed out.
        // This device stays signed in.
        this.devices.revokeAllExcept(tx, user.id, auth.deviceId, now);
      },
      { behavior: "immediate" },
    );
    this.logger.log(
      { event: "auth.password_changed", userId: user.id, deviceId: auth.deviceId },
      "Password changed; other devices signed out",
    );
  }

  me(auth: Pick<AuthContext, "userId" | "deviceId">): Me {
    const user = this.requireUser(auth.userId);
    const device = this.devices.activeById(auth.userId, auth.deviceId);
    if (device === undefined)
      throw new ApiError(401, "auth.required", "This device is signed out.");
    return {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
      settings: parseSettings(user.settings),
      device: { id: device.id, name: device.name, platform: device.platform },
      server: { storage: this.disk.state() },
      limits: {
        maxUploadMb: this.config.maxUploadMb,
        maxRecordingSeconds: this.config.maxRecordingSeconds,
        ...LIMITS,
      },
    };
  }

  /** Last write wins per key. Settings are changed online only, so there is no mutation id. */
  updateSettings(auth: AuthContext, patch: SettingsPatch): Me {
    const { displayName, ...settingsPatch } = patch;
    this.db.transaction(
      (tx) => {
        const user = this.users.byId(auth.userId, tx);
        if (user === undefined)
          throw new ApiError(401, "auth.required", "This account no longer exists.");
        const current = parseSettings(user.settings);
        const next = {
          ...current,
          ...Object.fromEntries(
            Object.entries(settingsPatch).filter(([, v]: [string, unknown]) => v !== undefined),
          ),
        };
        const changed =
          JSON.stringify(next) !== JSON.stringify(current) ||
          (displayName !== undefined && displayName !== user.displayName);
        if (!changed) return;
        this.users.update(tx, user.id, {
          settings: JSON.stringify({
            ...next,
            backgroundHighWater: this.backgroundHighWater(user.settings),
          }),
          displayName: displayName ?? user.displayName,
          updatedAt: this.clock.iso(),
        });
        this.changes.record(tx, user.id, "settings", user.id);
      },
      { behavior: "immediate" },
    );
    // Key names only: a value (the display name) can be personal.
    this.logger.debug(
      {
        event: "settings.updated",
        userId: auth.userId,
        keys: Object.keys(patch).filter((key) => patch[key as keyof SettingsPatch] !== undefined),
      },
      "Settings updated",
    );
    return this.me(auth);
  }

  /** Server-owned setting: changes whenever the image does, so other devices re-download it. 0 = none. */
  setBackgroundVersion(auth: AuthContext, action: "bump" | "clear"): Me {
    this.db.transaction(
      (tx) => {
        const user = this.users.byId(auth.userId, tx);
        if (user === undefined)
          throw new ApiError(401, "auth.required", "This account no longer exists.");
        const current = parseSettings(user.settings);
        // Never reuse a number: the version only ever grows while an image exists.
        const next =
          action === "clear"
            ? 0
            : Math.max(current.backgroundVersion, this.backgroundHighWater(user.settings)) + 1;
        if (next === current.backgroundVersion) return;
        const stored = {
          ...current,
          backgroundVersion: next,
          backgroundHighWater: Math.max(next, this.backgroundHighWater(user.settings)),
        };
        this.users.update(tx, user.id, {
          settings: JSON.stringify(stored),
          updatedAt: this.clock.iso(),
        });
        this.changes.record(tx, user.id, "settings", user.id);
      },
      { behavior: "immediate" },
    );
    this.logger.log(
      {
        event: action === "clear" ? "background.removed" : "background.set",
        userId: auth.userId,
      },
      action === "clear" ? "Background removed" : "Background set",
    );
    return this.me(auth);
  }

  /** The highest background version ever used, kept beside the settings so a new image after a delete gets a new number. */
  private backgroundHighWater(settingsJson: string): number {
    try {
      const value = (JSON.parse(settingsJson) as { backgroundHighWater?: unknown })
        .backgroundHighWater;
      return typeof value === "number" ? value : 0;
    } catch {
      return 0;
    }
  }

  private requireUser(userId: string): UserRow {
    const user = this.users.byId(userId);
    if (user === undefined)
      throw new ApiError(401, "auth.required", "This account no longer exists.");
    return user;
  }
}
