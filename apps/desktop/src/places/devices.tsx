// The devices signed in to this account, as a table. Any can be renamed; any but this one signed
// out.
import { deviceZone, localParts } from "@repo/core";
import { useQuery } from "@tanstack/react-query";
import { LogOut, Pencil } from "lucide-react";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { debugPages } from "../debug/page";
import { queryClient } from "../lib/app-state";
import { type MenuAction, type RowMenu, chromeActions } from "../lib/chrome";
import { formatDay } from "../lib/dates";
import { type Schemas, listed, result, serverApi } from "../lib/server";
import { toast } from "../lib/toast";
import { uiActions } from "../lib/ui";
import { DotsKey, rowMenuHandlers } from "../ui/chrome";
import { Chip, Key, PlaceBar } from "../ui/kit";
import { NameDialog } from "../ui/name-dialog";
import { Figure, Heading, TableLine, TablePlate } from "../ui/table";

type Device = Schemas["DeviceDto"];

/** `--page dialog`: Devices, then the first device's rename dialog. */
let renameWhenLoaded = false;
debugPages.set("dialog", () => {
  renameWhenLoaded = true;
  uiActions.go("devices");
});

const QUERY = ["devices"];

export function DevicesPlace() {
  const { t } = useTranslation();
  // Asked again each time the place opens: the list is the server's, and changes elsewhere.
  const list = useQuery({
    queryKey: QUERY,
    queryFn: () => listed(serverApi.GET("/api/v1/devices")),
    staleTime: 0,
  });
  const devices = list.data?.devices ?? [];

  const act = useCallback(
    async (done: Promise<{ ok: boolean }>, failed: string) => {
      const result = await done;
      await queryClient.invalidateQueries({ queryKey: QUERY });
      if (!result.ok) toast.error(failed, t("errors.notDone"));
    },
    [t],
  );

  const rename = useCallback(
    (device: Device) => {
      chromeActions.show(
        t("devices.rename"),
        <NameDialog
          label={t("devices.name")}
          initial={device.name}
          save={(name) =>
            void act(
              result(
                serverApi.PATCH("/api/v1/devices/{id}", {
                  params: { path: { id: device.id } },
                  body: { name },
                }),
              ),
              t("failed.deviceName"),
            )
          }
        />,
      );
    },
    [act, t],
  );

  useEffect(() => {
    const first = list.data?.devices[0];
    if (renameWhenLoaded && first) {
      renameWhenLoaded = false;
      rename(first);
    }
  }, [list.data, rename]);

  const menu = (device: Device): RowMenu => {
    const actions: MenuAction[] = [
      {
        id: "rename",
        label: t("devices.rename"),
        icon: <Pencil />,
        tone: "info",
        run: () => {
          rename(device);
        },
      },
    ];
    // This computer signs out from the settings, not from here.
    if (!device.current) {
      actions.push({
        id: "signOut",
        label: t("devices.signOut"),
        icon: <LogOut />,
        tone: "danger",
        run: () =>
          void act(
            result(
              serverApi.DELETE("/api/v1/devices/{id}", { params: { path: { id: device.id } } }),
            ),
            t("failed.deviceSignOut"),
          ),
      });
    }
    return { id: device.id, title: device.name, actions };
  };

  return (
    <div className="flex h-full flex-col">
      <PlaceBar title={t("devices.title")}>
        <Key kind="flat" height={32} disabled={list.isFetching} onClick={() => void list.refetch()}>
          {t("common.refresh")}
        </Key>
      </PlaceBar>
      <div className="flex-1 overflow-y-auto p-5">
        <div className="flex max-w-[860px] flex-col gap-3">
          <p className="text-caption text-muted">{t("devices.note")}</p>
          <TablePlate>
            <TableLine isHeading>
              <Heading text={t("devices.name")} />
              <Heading text={t("devices.platformHeading")} width={90} />
              <Heading text={t("devices.seen")} width={110} />
              <Heading text={t("sync.version")} width={70} />
              <span className="w-8 shrink-0" />
            </TableLine>
            {devices.map((device, index) => (
              <TableLine
                key={device.id}
                isLast={index === devices.length - 1}
                {...rowMenuHandlers(device.id, () => menu(device))}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate text-body font-medium text-ink">{device.name}</span>
                  {device.current && <Chip label={t("devices.thisOne")} tone="ok" />}
                </span>
                <Figure text={t(`devices.platform.${device.platform}`)} width={90} />
                <Figure
                  text={formatDay(localParts(device.lastSeenAt, deviceZone()).date)}
                  width={110}
                />
                <Figure text={device.clientVersion} width={70} />
                <DotsKey label={t("devices.actions")} menu={() => menu(device)} />
              </TableLine>
            ))}
          </TablePlate>
        </div>
      </div>
    </div>
  );
}
