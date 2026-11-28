import { deviceZone, formatDuration, formatSize, localParts, type SyncProblem } from "@repo/core";
import { useEffect, useState } from "react";
import type { ParseKeys } from "i18next";
import { useTranslation } from "react-i18next";
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { File, type Directory } from "expo-file-system";
import { SafeAreaView } from "react-native-safe-area-context";

import { Line, Section } from "~/components/screen";
import { SyncChip } from "~/components/sync-chip";
import { TopBar } from "~/components/top-bar";
import { Button } from "~/components/ui/button";
import { Chip } from "~/components/ui/chip";
import { Mono, Text } from "~/components/ui/text";
import { tendCache } from "~/lib/cache";
import { formatShortDate, useNow } from "~/lib/dates";
import { lengthOf, useAppUpdate, useDiary, useSession, useSyncStatus } from "~/lib/diary";
import { CLIENT_VERSION } from "~/lib/api";
import { act, syncAtOnce, syncHistory } from "~/lib/engine";
import { audioDirectory, cacheDirectory } from "~/lib/engine/audio-files";
import { MIN_SERVER_VERSION } from "~/lib/release";
import { usePalette } from "~/lib/theme";
import { toast } from "~/lib/toast";
import { useRefresh } from "~/lib/use-refresh";

type Usage = { count: number; bytes: number };

function usage(directory: Directory, extension: string): Usage {
  let count = 0;
  let bytes = 0;
  if (directory.exists)
    for (const item of directory.list())
      if (item instanceof File && item.name.endsWith(extension) && item.size > 0) {
        count += 1;
        bytes += item.size;
      }
  return { count, bytes };
}

/**
 * Opened from the sync state in the top bar: whether the server can be reached, what is
 * still waiting to go to it (entry by entry), what is on the phone, and the last syncs.
 */
export default function SyncScreen() {
  const { t, i18n } = useTranslation();
  const diary = useDiary();
  const status = useSyncStatus();
  const session = useSession();
  const [sizes, setSizes] = useState<{ captures: Usage; copies: Usage } | undefined>();
  // Measured after the screen is up and again when a sync ends; the folders are not watched.
  useEffect(() => {
    if (status.syncing) return;
    const timer = setTimeout(
      () =>
        setSizes({
          captures: usage(audioDirectory(), ".aac"),
          copies: usage(cacheDirectory(), ".m4a"),
        }),
      0,
    );
    return () => clearTimeout(timer);
  }, [status.syncing]);

  // Every entry with something the server does not have yet, newest first: the entry
  // itself, or only its recording.
  const today = localParts(useNow(), deviceZone()).date;
  const unsentAudio = new Map(
    (diary?.audio ?? [])
      .filter((a) => a.state === "pending" || a.state === "conflict")
      .map((a) => [a.entryId, a]),
  );
  const waiting = (diary?.entries ?? [])
    .filter((e) => e.version === 0 || unsentAudio.has(e.id))
    .sort((a, b) => (a.pinnedAt < b.pinnedAt ? 1 : -1))
    .map((e) => {
      const parts = localParts(e.pinnedAt, e.pinnedTz);
      return {
        id: e.id,
        title: e.title,
        unsent: e.version === 0,
        conflict: unsentAudio.get(e.id)?.state === "conflict",
        length: lengthOf(diary, e.id),
        when: `${formatShortDate(parts.date, today, i18n.language)} · ${parts.time}`,
      };
    });
  // Refused by the server: changes it would not take, recordings it marked as a conflict.
  const parked =
    (diary?.outbox ?? []).filter((item) => item.parked === true).length +
    (diary?.audio ?? []).filter((file) => file.state === "conflict").length;
  const time = new Intl.DateTimeFormat(i18n.language, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const runs = syncHistory();

  const refreshControl = useRefresh(() => syncAtOnce().then(tendCache));

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      <TopBar title={t("sync.title")} />
      <ScrollView contentContainerClassName="gap-3 p-4" refreshControl={refreshControl}>
        <Section title={t("sync.server")}>
          <View className="h-9 flex-row items-center justify-between">
            <Text className="text-muted">{t("sync.state")}</Text>
            <Chip
              bare
              tone={status.reach === "ok" ? "ok" : status.reach === "offline" ? "neutral" : "warn"}
              label={t(`sync.reach.${status.reach}`)}
            />
          </View>
          <Line label={t("sync.address")} value={session?.serverUrl ?? "–"} dense />
          <Line label={t("sync.serverVersion")} value={status.server?.version ?? "–"} dense />
          <Line label={t("sync.appVersion")} value={CLIENT_VERSION} dense />
          <VersionNotice
            serverTooOld={status.serverTooOld}
            serverVersion={status.server?.version ?? ""}
          />
          <Line
            label={t("sync.lastAnswer")}
            value={
              status.server === undefined
                ? "–"
                : t("sync.answered", {
                    time: time.format(status.server.at),
                    ms: status.server.pingMs,
                  })
            }
            dense
          />
          {status.reach === "ok" ? null : (
            <>
              <Line
                label={t("sync.nextTry")}
                value={status.retryAt > 0 ? time.format(status.retryAt) : "–"}
                dense
              />
              {/* Why nothing is being sent, and that nothing is lost by it. */}
              <Text className="pb-1 text-caption text-muted">
                {t(`sync.reachNote.${status.reach}`)}
              </Text>
            </>
          )}
        </Section>

        {/* A full server is said where it matters: recordings are waiting, and why. */}
        {status.serverStorage === "full" ? (
          <Text className="text-caption text-accent">{t("sync.serverFullNote")}</Text>
        ) : null}

        <Section title={t("sync.now")}>
          <View className="h-9 flex-row items-center justify-between">
            <Text className="text-muted">{t("sync.state")}</Text>
            <SyncChip />
          </View>
          <Line label={t("sync.attention")} value={String(parked)} dense />
          {/* Why the last sync did not get through, in words and with the code, so a
              problem can be told to whoever runs the server. */}
          <Line
            label={t("sync.problem.label")}
            value={
              status.problem === undefined
                ? "–"
                : `${time.format(Date.parse(status.problem.at))} · ${
                    status.problem.status === 0 ? "" : `${status.problem.status} `
                  }${status.problem.code}`
            }
            dense
          />
          {parked > 0 ? (
            <Button
              label={t("sync.resend")}
              size="sm"
              fullWidth
              onPress={() =>
                void act({ action: "resendRefused" }).then(syncAtOnce, () =>
                  toast.error(t("failed.resend"), t("errors.generic")),
                )
              }
            />
          ) : null}
          {status.problem !== undefined ? (
            <Text className="pb-1 text-caption text-muted">{t(problemKey(status.problem))}</Text>
          ) : null}
          <Button
            label={t("sync.syncNow")}
            variant="accent"
            loading={status.syncing}
            fullWidth
            onPress={() => void syncAtOnce().then(tendCache)}
          />
        </Section>

        <Section title={t("sync.waitingCount", { count: waiting.length })}>
          {waiting.length === 0 ? (
            <Text className="py-2 text-caption text-muted">{t("sync.nothingWaiting")}</Text>
          ) : null}
          {waiting.map((item, i) => (
            <View
              key={item.id}
              className={`gap-0.5 py-2 ${i === waiting.length - 1 ? "" : "border-b border-border"}`}
            >
              <View className="flex-row items-center gap-2">
                <Text
                  className={
                    item.title === null ? "shrink font-medium text-muted" : "shrink font-medium"
                  }
                  numberOfLines={1}
                >
                  {item.title ?? t("day.untitled")}
                </Text>
                <View className="flex-1" />
                <Chip
                  bare
                  tone={item.conflict ? "error" : "warn"}
                  label={t(
                    item.conflict
                      ? "sync.wait.refused"
                      : item.unsent
                        ? "sync.wait.entry"
                        : "sync.wait.audio",
                  )}
                />
              </View>
              <Mono className="text-caption text-muted" numberOfLines={1}>
                {item.when}
                {item.length === undefined ? "" : ` · ${formatDuration(item.length)}`}
                {` · ${item.id.slice(-8)}`}
              </Mono>
            </View>
          ))}
        </Section>

        <Section title={t("sync.onPhone")}>
          <Line
            label={t("sync.entries")}
            value={String((diary?.entries ?? []).filter((e) => e.deletedAt === null).length)}
            dense
          />
          <Line
            label={t("sync.recordings")}
            value={
              sizes === undefined
                ? "–"
                : t("sync.files", {
                    count: sizes.captures.count,
                    size: formatSize(sizes.captures.bytes),
                  })
            }
            dense
          />
          <Line
            label={t("sync.copies")}
            value={
              sizes === undefined
                ? "–"
                : t("sync.files", {
                    count: sizes.copies.count,
                    size: formatSize(sizes.copies.bytes),
                  })
            }
            dense
          />
        </Section>

        <Section title={t("sync.history")}>
          {runs.length === 0 ? (
            <Text className="py-2 text-caption text-muted">{t("sync.none")}</Text>
          ) : null}
          {runs.map((run) => (
            <View key={run.at} className="h-8 flex-row items-center gap-3">
              <Mono className="text-caption">{time.format(run.at)}</Mono>
              <Chip
                bare
                tone={run.ok ? "ok" : run.reach === "ok" ? "error" : "warn"}
                label={
                  run.ok
                    ? t("sync.ok")
                    : run.reach === "ok"
                      ? t("sync.failed")
                      : t(`sync.reach.${run.reach}`)
                }
              />
              <Mono className="flex-1 text-right text-caption text-muted">
                {t("sync.took", { seconds: (run.tookMs / 1000).toFixed(1) })}
              </Mono>
            </View>
          ))}
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * Under the two versions: a newer app, or this one too old for the server, as one line that
 * leads to Settings, where the update is; or the server too old for this app, whose fix is on
 * the server. The sync chip says the last two everywhere.
 */
function VersionNotice({
  serverTooOld,
  serverVersion,
}: {
  serverTooOld: boolean;
  serverVersion: string;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const update = useAppUpdate();
  if (update !== undefined) {
    const needed = update.kind === "needed";
    const color = needed ? palette.danger : palette.accent;
    return (
      <Pressable
        onPress={() => router.push({ pathname: "/settings", params: { tab: "app" } })}
        accessibilityRole="button"
        className="-mx-1 h-9 flex-row items-center gap-3 rounded-control px-1"
        style={({ pressed }) => ({ backgroundColor: pressed ? palette.border : undefined })}
      >
        <Text className="text-muted">{t("sync.appUpdate")}</Text>
        <Text className="flex-1 text-right font-semibold" style={{ color }} numberOfLines={1}>
          {needed ? t("status.outdated") : t("sync.updateHere", { version: update.version })}
        </Text>
        <ChevronRight size={18} color={color} />
      </Pressable>
    );
  }
  if (!serverTooOld) return null;
  return (
    <Text className="pb-2 pt-1 text-caption text-danger">
      {t("sync.serverTooOldNote", { server: serverVersion, min: MIN_SERVER_VERSION })}
    </Text>
  );
}

/** What a problem means, in a sentence. */
function problemKey({ status, code }: SyncProblem): `sync.problem.${string}` & ParseKeys {
  if (code === "offline") return "sync.problem.offline";
  if (code === "unreachable" || code === "network") return "sync.problem.unreachable";
  if (code === "not-from-the-server") return "sync.problem.notServer";
  if (code === "storage.full") return "sync.problem.full";
  if (status >= 500) return "sync.problem.server";
  return "sync.problem.refused";
}
