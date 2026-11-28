import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Logger } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { Platform } from "../auth/auth.schemas.js";
import { ApiError, ApiErrors } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { Uuid } from "../common/validation.js";
import { DevicesRepo, type DeviceRow } from "./devices.repo.js";

const Device = z
  .object({
    id: z.string(),
    name: z.string(),
    platform: Platform,
    clientVersion: z.string(),
    createdAt: z.string(),
    lastSeenAt: z.string(),
    current: z.boolean().meta({ description: "True for the device making this request." }),
  })
  .meta({ id: "DeviceDto" });
type Device = z.infer<typeof Device>;
const DeviceList = z.object({ devices: z.array(Device) }).meta({ id: "DeviceListDto" });
const RenameDevice = z
  .strictObject({ name: z.string().trim().min(1).max(80) })
  .meta({ id: "RenameDeviceDto" });

@ApiTags("devices")
@Controller("devices")
@Authed()
export class DevicesController {
  private readonly logger = new Logger("Devices");
  constructor(
    private readonly devices: DevicesRepo,
    private readonly clock: Clock,
  ) {}

  @Get()
  @ApiOperation({ operationId: "listDevices", summary: "The caller's signed-in devices." })
  @ApiOkResponse({ standardSchema: DeviceList })
  list(@Auth() auth: AuthContext): z.infer<typeof DeviceList> {
    return { devices: this.devices.listActive(auth.userId).map((d) => toDto(d, auth)) };
  }

  @Patch(":id")
  @ApiOperation({ operationId: "renameDevice" })
  @ApiOkResponse({ standardSchema: Device })
  @ApiErrors(404)
  rename(
    @Auth() auth: AuthContext,
    @Param("id", { schema: Uuid }) id: string,
    @Body({ schema: RenameDevice }) body: z.infer<typeof RenameDevice>,
  ): Device {
    const device = this.devices.rename(auth.userId, id, body.name);
    // Another user's device, a signed-out one and a missing one look the same from here.
    if (device === undefined) throw new ApiError(404, "not_found", "No such device.");
    return toDto(device, auth);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({
    operationId: "revokeDevice",
    summary: "Sign a device out. Its unsynced data stays on the device.",
  })
  @ApiResponse({ status: 204 })
  @ApiErrors(404)
  revoke(@Auth() auth: AuthContext, @Param("id", { schema: Uuid }) id: string): void {
    if (!this.devices.revoke(auth.userId, id, this.clock.iso()))
      throw new ApiError(404, "not_found", "No such device.");
    this.logger.log(
      { event: "devices.revoked", userId: auth.userId, deviceId: id, by: auth.deviceId },
      "Device signed out",
    );
  }
}

function toDto(d: DeviceRow, auth: AuthContext): Device {
  return {
    id: d.id,
    name: d.name,
    platform: d.platform,
    clientVersion: d.clientVersion,
    createdAt: d.createdAt,
    lastSeenAt: d.lastSeenAt,
    current: d.id === auth.deviceId,
  };
}
