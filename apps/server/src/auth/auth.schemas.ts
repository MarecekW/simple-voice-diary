import { z } from "zod";
import { SettingsSchema } from "../account/settings.js";
import { StorageState } from "../common/disk.js";

export const Username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, "3–32 characters: letters, digits, dot, dash, underscore");
const NewPassword = z.string().min(10, "At least 10 characters").max(200);
export const Platform = z.enum(["android", "ios", "macos", "windows", "linux"]);
const DeviceName = z.string().trim().min(1).max(80);

export const RegisterSchema = z
  .strictObject({
    username: Username,
    displayName: z.string().trim().min(1).max(80),
    password: NewPassword,
    deviceName: DeviceName,
    platform: Platform,
  })
  .meta({ id: "RegisterDto" });

export const LoginSchema = z
  .strictObject({
    username: Username,
    password: z.string().min(1).max(200),
    deviceName: DeviceName,
    platform: Platform,
    readOnly: z.boolean().optional().meta({
      description:
        "Sign in to read only: the token can pull changes, download audio and sign out. Everything else answers 403 auth.read_only.",
    }),
  })
  .meta({ id: "LoginDto" });

export const ChangePasswordSchema = z
  .strictObject({ currentPassword: z.string().min(1).max(200), newPassword: NewPassword })
  .meta({ id: "ChangePasswordDto" });

export const SetupStatusSchema = z
  .object({ needsSetup: z.boolean().meta({ description: "True while the server has no users." }) })
  .meta({ id: "SetupStatusDto" });

export const MeSchema = z
  .object({
    user: z.object({
      id: z.string(),
      username: z.string(),
      displayName: z.string(),
      role: z.enum(["admin", "member"]),
      mustChangePassword: z.boolean(),
    }),
    settings: SettingsSchema,
    device: z.object({ id: z.string(), name: z.string(), platform: Platform }),
    server: z.object({
      storage: StorageState.meta({
        description:
          "How full the server's disk is. low: nine tenths or more used. full: uploads are refused until there is room; recordings wait on the devices.",
      }),
    }),
    limits: z.object({
      maxUploadMb: z.int(),
      maxRecordingSeconds: z.int().meta({
        description:
          "Longest recording the server accepts. A client stops recording a little before it.",
      }),
      titleMaxLength: z.int(),
      noteMaxLength: z.int(),
      tagMaxLength: z.int(),
      tagsPerEntry: z.int(),
    }),
  })
  .meta({ id: "MeDto" });
export type Me = z.infer<typeof MeSchema>;

export const SessionSchema = z
  .object({
    token: z.string().meta({ description: "Device token. Shown once; store it securely." }),
    me: MeSchema,
  })
  .meta({ id: "SessionDto" });
export type Session = z.infer<typeof SessionSchema>;
