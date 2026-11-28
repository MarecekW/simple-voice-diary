import { cleanLine, formatSize } from "@repo/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, ShieldAlert, ShieldOff, UserCheck, UserX } from "lucide-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Line, Section } from "~/components/screen";
import { TopBar } from "~/components/top-bar";
import { Button } from "~/components/ui/button";
import { Chip } from "~/components/ui/chip";
import { Field } from "~/components/ui/field";
import { RowMenu, Sheet, type MenuAction } from "~/components/ui/sheet";
import { Tabs } from "~/components/ui/tabs";
import { Mono, Text } from "~/components/ui/text";
import { apiFor, attempt } from "~/lib/api";
import { useSession } from "~/lib/diary";
import { updateSession } from "~/lib/session";
import { reason, toast } from "~/lib/toast";
import { useRefresh } from "~/lib/use-refresh";

/**
 * The admin menu: the server's state and its users. An admin sees counts and
 * storage, never anyone's diary.
 */
export default function AdminScreen() {
  const { t } = useTranslation();
  const session = useSession();
  const client = useQueryClient();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  /** A temporary password is shown once, to be passed on to the user. */
  const [issued, setIssued] = useState<{ username: string; password: string } | undefined>();
  /** The user whose name is being changed, and the name as typed so far. */
  const [renaming, setRenaming] = useState<{ id: string; name: string } | undefined>();
  const [tab, setTab] = useState<"server" | "users" | "add">("server");

  const status = useQuery({
    queryKey: ["admin-status"],
    enabled: session !== null,
    queryFn: async () => {
      if (session === null) return null;
      const result = await attempt((signal) =>
        apiFor(session.serverUrl).GET("/api/v1/admin/status", { signal }),
      );
      if (!result.ok) throw new Error(result.code);
      return result.data;
    },
  });
  const users = useQuery({
    queryKey: ["admin-users"],
    enabled: session !== null,
    queryFn: async () => {
      if (session === null) return [];
      const result = await attempt((signal) =>
        apiFor(session.serverUrl).GET("/api/v1/users", { signal }),
      );
      if (!result.ok) throw new Error(result.code);
      return result.data.users;
    },
  });
  const refresh = async (): Promise<void> => {
    await client.invalidateQueries({ queryKey: ["admin-users"] });
    await client.invalidateQueries({ queryKey: ["admin-status"] });
  };
  const refreshControl = useRefresh(refresh);
  if (session === null) return null;

  async function create() {
    if (session === null) return;
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).POST("/api/v1/users", {
        signal,
        body: {
          username: username.trim().toLowerCase(),
          displayName: cleanLine(displayName).trim(),
        },
      }),
    );
    if (!result.ok) {
      toast.error(
        t("failed.userCreate"),
        reason(result.code, {
          "request.invalid": t("admin.badUsername"),
          "users.username_taken": t("admin.taken"),
        }),
      );
      return;
    }
    if (result.data.temporaryPassword !== undefined)
      setIssued({ username: result.data.user.username, password: result.data.temporaryPassword });
    setUsername("");
    setDisplayName("");
    setTab("users");
    await refresh();
  }

  async function update(
    id: string,
    body: {
      displayName?: string;
      disabled?: boolean;
      resetPassword?: true;
      role?: "admin" | "member";
    },
  ) {
    if (session === null) return;
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).PATCH("/api/v1/users/{id}", {
        params: { path: { id } },
        body,
        signal,
      }),
    );
    if (!result.ok)
      toast.error(
        body.displayName !== undefined
          ? t("failed.name")
          : body.resetPassword === true
            ? t("failed.userReset")
            : body.role !== undefined
              ? t("failed.userRole")
              : body.disabled === true
                ? t("failed.userDisable")
                : t("failed.userEnable"),
        reason(result.code, { "users.last_admin": t("admin.lastAdmin") }),
      );
    if (result.ok && result.data.temporaryPassword !== undefined)
      setIssued({ username: result.data.user.username, password: result.data.temporaryPassword });
    // An admin's own new name is this phone's name for them too.
    if (result.ok && id === session.userId)
      updateSession({ displayName: result.data.user.displayName });
    await refresh();
  }

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      <TopBar title={t("admin.title")} />
      <Tabs
        tabs={[
          { key: "server", label: t("admin.server") },
          { key: "users", label: t("admin.users") },
          { key: "add", label: t("admin.newUser") },
        ]}
        value={tab}
        onChange={setTab}
      />
      <ScrollView
        contentContainerClassName="gap-3 p-4"
        keyboardShouldPersistTaps="handled"
        refreshControl={refreshControl}
      >
        {issued !== undefined ? (
          <Section title={t("admin.temporaryPassword")}>
            <Text className="text-caption text-muted">
              {t("admin.temporaryNote", { username: issued.username })}
            </Text>
            <Mono selectable className="py-1 font-mono-medium text-title">
              {issued.password}
            </Mono>
            <Button
              label={t("admin.noted")}
              variant="flat"
              size="sm"
              fullWidth
              onPress={() => setIssued(undefined)}
            />
          </Section>
        ) : null}

        {tab === "server" ? (
          <Section title={t("admin.server")}>
            {status.data == null ? (
              <Text className="py-1 text-caption text-muted">{"–"}</Text>
            ) : (
              <>
                <Line label={t("admin.version")} value={status.data.version} dense />
                <Line label={t("admin.users")} value={String(status.data.userCount)} dense />
                <Line
                  label={t("admin.disk")}
                  value={t("admin.diskValue", {
                    free: formatSize(status.data.disk.freeBytes),
                    total: formatSize(status.data.disk.totalBytes),
                  })}
                  dense
                />
                <Line
                  label={t("admin.database")}
                  value={formatSize(status.data.disk.databaseBytes)}
                  dense
                />
                {/* A line each: three numbers in one line do not fit a narrow phone. */}
                <Line label={t("admin.jobsQueued")} value={String(status.data.jobs.queued)} dense />
                <Line
                  label={t("admin.jobsRunning")}
                  value={String(status.data.jobs.running)}
                  dense
                />
                <Line label={t("admin.jobsFailed")} value={String(status.data.jobs.failed)} dense />
              </>
            )}
          </Section>
        ) : null}

        {(tab === "users" ? (users.data ?? []) : []).map((user) => {
          const self = user.id === session.userId;
          return (
            // One plate per user: the name, the sign-in name under it, what they use. What
            // can be done to them is behind the three dots, as on every list.
            <View
              key={user.id}
              className="flex-row items-center gap-2 rounded-block border border-border bg-card py-2.5 pl-3 pr-1"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-center gap-2">
                  <Text className="shrink font-semibold" numberOfLines={1}>
                    {user.displayName}
                  </Text>
                  {user.role === "admin" ? (
                    <Chip bare tone="warn" label={t("admin.admin")} />
                  ) : null}
                  {user.disabled ? <Chip bare tone="error" label={t("admin.disabled")} /> : null}
                  {self ? <Chip bare tone="ok" label={t("admin.you")} /> : null}
                </View>
                <Mono className="text-caption text-muted" numberOfLines={1}>
                  {user.username}
                </Mono>
                <Mono className="text-caption text-muted" numberOfLines={1}>
                  {t("admin.usage", {
                    entries: user.entryCount,
                    size: formatSize(user.storageBytes),
                    devices: user.deviceCount,
                  })}
                </Mono>
              </View>
              <RowMenu
                title={user.displayName}
                subtitle={user.username}
                label={t("admin.actions")}
                actions={[
                  {
                    key: "rename",
                    label: t("admin.rename"),
                    icon: Pencil,
                    tone: "info",
                    onPress: () => setRenaming({ id: user.id, name: user.displayName }),
                  },
                  // Nobody resets, disables or demotes themselves from here.
                  ...(self
                    ? []
                    : ([
                        {
                          key: "reset",
                          label: t("admin.resetPassword"),
                          icon: KeyRound,
                          tone: "warn",
                          onPress: () => void update(user.id, { resetPassword: true }),
                        },
                        user.disabled
                          ? {
                              key: "enable",
                              label: t("admin.enable"),
                              icon: UserCheck,
                              tone: "ok",
                              onPress: () => void update(user.id, { disabled: false }),
                            }
                          : {
                              key: "disable",
                              label: t("admin.disable"),
                              icon: UserX,
                              tone: "danger",
                              onPress: () => void update(user.id, { disabled: true }),
                            },
                        user.role === "admin"
                          ? {
                              key: "member",
                              label: t("admin.makeMember"),
                              icon: ShieldOff,
                              tone: "plain",
                              onPress: () => void update(user.id, { role: "member" }),
                            }
                          : {
                              key: "admin",
                              label: t("admin.makeAdmin"),
                              icon: ShieldAlert,
                              tone: "danger",
                              onPress: () => void update(user.id, { role: "admin" }),
                            },
                      ] satisfies MenuAction[])),
                ]}
              />
            </View>
          );
        })}

        {/* Renaming: a sheet with the name in a field, above the keyboard. */}
        <Sheet
          open={renaming !== undefined}
          onClose={() => setRenaming(undefined)}
          title={t("admin.rename")}
        >
          <Field
            label={t("setup.displayName")}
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
            onPress={() => {
              if (renaming === undefined) return;
              void update(renaming.id, { displayName: cleanLine(renaming.name).trim() });
              setRenaming(undefined);
            }}
          />
        </Sheet>

        {tab === "add" ? (
          <Section title={t("admin.newUser")}>
            <Field
              label={t("signIn.username")}
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Field
              label={t("setup.displayName")}
              value={displayName}
              onChangeText={setDisplayName}
            />
            <Button
              label={t("admin.create")}
              variant="accent"
              disabled={username.trim() === "" || displayName.trim() === ""}
              fullWidth
              onPress={() => void create()}
            />
          </Section>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
