import { KeptPanel } from "~/components/settings/kept-panel";
import { UpdatePanel } from "~/components/settings/update-panel";
import { cleanLine, DEFAULT_SETTINGS } from "@repo/core";
import { useRouter, useLocalSearchParams } from "expo-router";
import { ChevronRight, Pencil } from "lucide-react-native";
import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Linking, Pressable, ScrollView, View } from "react-native";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { Line, Panel } from "~/components/screen";
import { TopBar } from "~/components/top-bar";
import { Button } from "~/components/ui/button";
import { Chip } from "~/components/ui/chip";
import { Field } from "~/components/ui/field";
import { Segments } from "~/components/ui/segments";
import { Sheet } from "~/components/ui/sheet";
import { Tabs } from "~/components/ui/tabs";
import { Toggle } from "~/components/ui/toggle";
import { keepScreenOn, setKeepScreenOn, subscribeKeepScreenOn } from "~/lib/keep-awake";
import { Text } from "~/components/ui/text";
import { apiFor, attempt, CLIENT_VERSION } from "~/lib/api";
import { useAppUpdate, useDiary, useSession, useSyncStatus } from "~/lib/diary";
import { REPO_URL } from "~/lib/release";
import { beforeSignOut, closeEngine } from "~/lib/engine";
import { tick } from "~/lib/haptics";
import { setSession, updateSession } from "~/lib/session";
import { changeSettings } from "~/lib/settings";
import { THEMES, usePalette } from "~/lib/theme";
import { reason, toast } from "~/lib/toast";

/** The pauses between entries that can be chosen, in milliseconds. */
const GAPS = [500, 1000, 1500, 2000] as const;

/** A line that leads to another page. */
function Link({
  label,
  to,
  last = false,
}: {
  label: string;
  to: "/trash" | "/devices" | "/password" | "/admin";
  last?: boolean;
}) {
  const router = useRouter();
  const palette = usePalette();
  return (
    <Pressable
      onPress={() => router.push(to)}
      accessibilityRole="button"
      className={`h-12 flex-row items-center justify-between px-3 ${last ? "" : "border-b border-border"}`}
    >
      <Text>{label}</Text>
      <ChevronRight size={18} color={palette.muted} />
    </Pressable>
  );
}

/**
 * Settings, in three tabs: the account and what belongs to it, playback, and the app
 * itself (how it looks, what it is, whether a newer one is out). Opened on the app's tab
 * with `?tab=app`.
 */
export default function SettingsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const session = useSession();
  const diary = useDiary();
  const status = useSyncStatus();
  const update = useAppUpdate();
  const params = useLocalSearchParams<{ tab?: string }>();
  const palette = usePalette();
  const screenOn = useSyncExternalStore(subscribeKeepScreenOn, keepScreenOn);
  /** The name as typed in the sheet; unset while the sheet is closed. */
  const [name, setName] = useState<string | undefined>();
  const [tab, setTab] = useState<"account" | "playback" | "app">(
    params.tab === "app" ? "app" : "account",
  );
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (session === null) return null;
  // Already with what was chosen here and not yet confirmed (`lib/settings.ts`).
  const settings = diary?.settings ?? DEFAULT_SETTINGS;
  const change = changeSettings;

  /** Save in the sheet: keeps the typed name, if it is new. */
  async function rename() {
    if (session === null || name === undefined) return;
    const next = cleanLine(name).trim();
    setName(undefined);
    if (next === "" || next === session.displayName) return;
    const before = session.displayName;
    updateSession({ displayName: next });
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).PATCH("/api/v1/me/settings", {
        body: { displayName: next },
        signal,
      }),
    );
    if (!result.ok) {
      updateSession({ displayName: before });
      toast.error(t("failed.name"), reason(result.code));
    }
  }

  async function signOut() {
    if (session === null) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    // Tell the server to forget this device. If it cannot be reached, sign out here anyway.
    // A recording in progress is saved first: after this there is no diary for it to go to.
    await beforeSignOut();
    await attempt((signal) => apiFor(session.serverUrl).POST("/api/v1/auth/logout", { signal }));
    closeEngine();
    setSession(null);
  }

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      <TopBar title={t("menu.title")} />
      <Tabs
        tabs={[
          { key: "account", label: t("menu.tabAccount") },
          { key: "playback", label: t("menu.playback") },
          { key: "app", label: t("menu.tabApp"), dot: update !== undefined },
        ]}
        value={tab}
        onChange={setTab}
      />
      <ScrollView contentContainerClassName="gap-3 p-4">
        {tab === "account" ? (
          <Panel title={t("menu.account")}>
            {/* The name others on this server see. Changed in a sheet, and kept with Save. */}
            <Pressable
              onPress={() => {
                tick();
                setName(session.displayName);
              }}
              accessibilityRole="button"
              accessibilityLabel={t("admin.rename")}
              className="h-12 flex-row items-center gap-3 border-b border-border px-3"
            >
              <Text className="text-muted">{t("menu.name")}</Text>
              <Text className="flex-1 text-right font-semibold" numberOfLines={1}>
                {session.displayName}
              </Text>
              <Pencil size={14} color={palette.muted} />
            </Pressable>
            <Line label={t("signIn.username")} value={session.username} />
            <Line label={t("menu.server")} value={session.serverUrl} />
            {/* How the server is, in a word; the sync page says the rest. */}
            <Pressable
              onPress={() => router.push("/sync")}
              accessibilityRole="button"
              className="h-12 flex-row items-center gap-3 px-3"
            >
              <Text className="text-muted">{t("menu.serverState")}</Text>
              <View className="flex-1 items-end">
                <Chip
                  bare
                  tone={
                    status.reach === "ok" ? "ok" : status.reach === "offline" ? "neutral" : "warn"
                  }
                  label={
                    status.reach === "ok" && status.server !== undefined
                      ? t("menu.serverOk", { version: status.server.version })
                      : t(`sync.reach.${status.reach}`)
                  }
                />
              </View>
              <ChevronRight size={18} color={palette.muted} />
            </Pressable>
          </Panel>
        ) : null}
        {tab === "app" ? (
          // Fades only when the news comes or goes with the tab open, not with the tab.
          <LayoutAnimationConfig skipEntering skipExiting>
            <UpdatePanel />
          </LayoutAnimationConfig>
        ) : null}
        {tab === "app" ? <KeptPanel /> : null}
        {tab === "app" ? (
          <Panel title={t("menu.recording")}>
            <Toggle label={t("menu.keepScreenOn")} on={screenOn} last onChange={setKeepScreenOn} />
          </Panel>
        ) : null}
        {tab === "app" ? (
          <Panel title={t("menu.appearance")}>
            <Segments
              options={THEMES.map((theme) => ({ key: theme, label: t(`menu.theme.${theme}`) }))}
              value={settings.theme}
              onChange={(theme) => void change({ theme })}
            />
          </Panel>
        ) : null}
        {tab === "playback" ? (
          <>
            <Panel title={t("menu.playback")}>
              <Toggle
                label={t("menu.transitionSounds")}
                on={settings.transitionSounds}
                onChange={(on) => void change({ transitionSounds: on })}
              />
              <Toggle
                label={t("menu.loudnessMatching")}
                on={settings.loudnessMatching}
                last
                onChange={(on) => void change({ loudnessMatching: on })}
              />
            </Panel>
            <Panel title={t("menu.gap")}>
              <Segments
                options={GAPS.map((ms) => ({
                  key: ms,
                  label: t("menu.gapValue", { seconds: ms / 1000 }),
                }))}
                // A pause set elsewhere to something in between lights the nearest key.
                value={GAPS.reduce((best, ms) =>
                  Math.abs(ms - settings.playbackGapMs) < Math.abs(best - settings.playbackGapMs)
                    ? ms
                    : best,
                )}
                onChange={(playbackGapMs) => void change({ playbackGapMs })}
              />
            </Panel>
          </>
        ) : null}
        {tab === "account" ? (
          <>
            <Panel title={t("menu.diary")}>
              <Link label={t("menu.trash")} to="/trash" />
              <Link label={t("menu.devices")} to="/devices" />
              <Link label={t("menu.password")} to="/password" last={session.role !== "admin"} />
              {session.role === "admin" ? <Link label={t("menu.admin")} to="/admin" last /> : null}
            </Panel>
            <Panel title={t("menu.session")}>
              <View className="gap-3 p-3">
                <Button
                  label={confirming ? t("menu.signOutConfirm") : t("common.signOut")}
                  variant={confirming ? "danger" : "hard"}
                  loading={busy}
                  fullWidth
                  onPress={() => void signOut()}
                />
                <Text className="text-caption text-muted">{t("menu.signOutNote")}</Text>
              </View>
            </Panel>
          </>
        ) : null}
        {tab === "app" ? (
          <Panel title={t("menu.about")}>
            <Line label={t("app.name")} value={t("menu.version", { version: CLIENT_VERSION })} />
            <View className="border-b border-border px-3 py-2.5">
              <Text className="text-caption text-muted">{t("menu.privacy")}</Text>
            </View>
            {/* The project's home: the code, the issues, every release. */}
            <View className="h-12 flex-row items-center justify-between border-b border-border px-3">
              <Text className="text-muted">{t("menu.source")}</Text>
              <Button
                label={t("menu.openGitHub")}
                size="sm"
                onPress={() => void Linking.openURL(REPO_URL)}
              />
            </View>
            <View className="h-11 justify-center px-3">
              <Text className="text-muted">{t("menu.madeBy")}</Text>
            </View>
          </Panel>
        ) : null}
      </ScrollView>
      <Sheet open={name !== undefined} onClose={() => setName(undefined)} title={t("admin.rename")}>
        <Field
          label={t("setup.displayName")}
          value={name ?? ""}
          onChangeText={setName}
          maxLength={80}
          autoFocus
        />
        <Button
          label={t("admin.save")}
          variant="accent"
          disabled={(name ?? "").trim() === ""}
          fullWidth
          onPress={() => void rename()}
        />
      </Sheet>
    </SafeAreaView>
  );
}
