import { cleanLine } from "@repo/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Pencil } from "lucide-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { TopBar } from "~/components/top-bar";
import { Chip } from "~/components/ui/chip";
import { Button } from "~/components/ui/button";
import { Field } from "~/components/ui/field";
import { RowMenu, Sheet, type MenuAction } from "~/components/ui/sheet";
import { Mono, Text } from "~/components/ui/text";
import { apiFor, attempt } from "~/lib/api";
import { formatShortDate } from "~/lib/dates";
import { useSession } from "~/lib/diary";
import { reason, toast } from "~/lib/toast";
import { useRefresh } from "~/lib/use-refresh";

/** The devices signed in to this account. Any but this one can be signed out from here. */
export default function DevicesScreen() {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const client = useQueryClient();
  /** The device whose name is being changed, and the name as typed so far. */
  const [renaming, setRenaming] = useState<{ id: string; name: string } | undefined>();
  const devices = useQuery({
    queryKey: ["devices", session?.userId ?? ""],
    enabled: session !== null,
    queryFn: async () => {
      if (session === null) return [];
      const result = await attempt((signal) =>
        apiFor(session.serverUrl).GET("/api/v1/devices", { signal }),
      );
      if (!result.ok) throw new Error(result.code);
      return result.data.devices;
    },
  });
  const refreshControl = useRefresh(() => client.invalidateQueries({ queryKey: ["devices"] }));
  if (session === null) return null;
  const today = new Date().toISOString().slice(0, 10);

  async function rename() {
    if (session === null || renaming === undefined) return;
    const { id, name } = renaming;
    setRenaming(undefined);
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).PATCH("/api/v1/devices/{id}", {
        params: { path: { id } },
        body: { name: cleanLine(name).trim() },
        signal,
      }),
    );
    if (!result.ok) toast.error(t("failed.deviceName"), reason(result.code));
    await client.invalidateQueries({ queryKey: ["devices"] });
  }

  async function revoke(id: string) {
    if (session === null) return;
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).DELETE("/api/v1/devices/{id}", {
        params: { path: { id } },
        signal,
      }),
    );
    if (!result.ok) toast.error(t("failed.deviceSignOut"), reason(result.code));
    await client.invalidateQueries({ queryKey: ["devices"] });
  }

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      <TopBar title={t("devices.title")} />
      <ScrollView contentContainerClassName="gap-3 p-4" refreshControl={refreshControl}>
        <Text className="px-1 text-caption text-muted">{t("devices.note")}</Text>
        {(devices.data ?? []).map((device) => (
          <View
            key={device.id}
            className="flex-row items-center gap-2 rounded-block border border-border bg-card py-2.5 pl-3 pr-1"
          >
            <View className="min-h-11 min-w-0 flex-1 justify-center gap-0.5">
              <View className="flex-row items-center gap-2">
                <Text className="shrink font-semibold" numberOfLines={1}>
                  {device.name}
                </Text>
                {device.current ? <Chip bare tone="ok" label={t("devices.thisOne")} /> : null}
              </View>
              <Mono className="text-caption text-muted" numberOfLines={1}>
                {t(`devices.platform.${device.platform}`)} ·{" "}
                {t("devices.lastSeen", {
                  date: formatShortDate(device.lastSeenAt.slice(0, 10), today, i18n.language),
                  version: device.clientVersion,
                })}
              </Mono>
            </View>
            <RowMenu
              title={device.name}
              subtitle={t(`devices.platform.${device.platform}`)}
              label={t("devices.actions")}
              actions={[
                {
                  key: "rename",
                  label: t("devices.rename"),
                  icon: Pencil,
                  tone: "info",
                  onPress: () => setRenaming({ id: device.id, name: device.name }),
                },
                // This device signs out from the settings, not from here.
                ...(device.current
                  ? []
                  : ([
                      {
                        key: "signOut",
                        label: t("devices.signOut"),
                        icon: LogOut,
                        tone: "danger",
                        onPress: () => void revoke(device.id),
                      },
                    ] satisfies MenuAction[])),
              ]}
            />
          </View>
        ))}
      </ScrollView>
      <Sheet
        open={renaming !== undefined}
        onClose={() => setRenaming(undefined)}
        title={t("devices.rename")}
      >
        <Field
          label={t("devices.name")}
          value={renaming?.name ?? ""}
          onChangeText={(name) =>
            setRenaming((was) => (was === undefined ? was : { ...was, name }))
          }
          maxLength={80}
          autoFocus
        />
        <Button
          label={t("admin.save")}
          variant="accent"
          disabled={(renaming?.name.trim() ?? "") === ""}
          fullWidth
          onPress={() => void rename()}
        />
      </Sheet>
    </SafeAreaView>
  );
}
