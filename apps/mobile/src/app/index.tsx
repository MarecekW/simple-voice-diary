import {
  dayAfter,
  dayQueue,
  deviceZone,
  entriesOn,
  type Entry,
  latestDayQueue,
  localParts,
  playableDays,
  queueFrom,
  timelineItems,
} from "@repo/core";
import { router } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Deck } from "~/components/deck";
import { tendCache, useNotPlayableOffline } from "~/lib/cache";
import { EntryFocus } from "~/components/entry-focus";
import type { RowRect } from "~/components/entry-row";
import { Timeline } from "~/components/timeline";
import { TopBar } from "~/components/top-bar";
import { Text } from "~/components/ui/text";
import { formatShortDate, useNow } from "~/lib/dates";
import { useDiary } from "~/lib/diary";
import { act, syncNow, syncAtOnce } from "~/lib/engine";
import { toast } from "~/lib/toast";
import {
  getPlayerSnapshot,
  pause,
  play,
  resume,
  savedPlayback,
  setFollowingDay,
  setInFront,
  stop as stopPlayback,
  subscribePlayer,
  type PlayItem,
} from "~/lib/player";
import { getRecordSnapshot, subscribeRecord } from "~/lib/record-controller";
import { saveAudio, shareAudio, type AudioOut } from "~/lib/share";

/**
 * The diary, the phone's home: the whole timeline, and the deck under it.
 * An entry is played by tapping it; the deck's PLAY key plays the latest day.
 */
export default function DiaryScreen() {
  const { t, i18n } = useTranslation();
  const diary = useDiary();
  const now = useNow();
  const zone = deviceZone();
  const current = localParts(now, zone);
  const entries = diary?.entries ?? [];
  // The entry being recorded is listed at once, in red, before it exists in the diary; when
  // it is saved the real entry takes its place under the same id, so the row does not move.
  const live = useSyncExternalStore(subscribeRecord, () => getRecordSnapshot().liveEntry);
  const provisional: Entry[] =
    live === undefined || entries.some((e) => e.id === live.entryId)
      ? []
      : [
          {
            id: live.entryId,
            pinnedAt: live.startedAt,
            pinnedTz: live.timeZone,
            recordedAt: live.startedAt,
            recordedTz: live.timeZone,
            title: null,
            note: null,
            tags: [],
            deletedAt: null,
            audioStatus: "awaiting_upload",
            version: 0,
          },
        ];
  const items = timelineItems([...entries, ...provisional], zone, now);
  const audio = new Map((diary?.audio ?? []).map((a) => [a.entryId, a]));
  const lengths = new Map<string, number>();
  for (const [entryId, measured] of Object.entries(diary?.serverAudio ?? {}))
    lengths.set(entryId, measured.durationMs);
  // The length known on this device wins until the server has measured the stored audio.
  for (const a of diary?.audio ?? [])
    if (!lengths.has(a.entryId)) lengths.set(a.entryId, a.durationMs);
  const playingId = useSyncExternalStore(subscribePlayer, () => getPlayerSnapshot().entryId);
  /** The entry brought to the front by a hold, and where its row was. */
  const [focus, setFocus] = useState<{ id: string; rect: RowRect } | undefined>();
  const playStatus = useSyncExternalStore(subscribePlayer, () => getPlayerSnapshot().status);
  const notPlayable = useNotPlayableOffline();

  const tags = new Map((diary?.tags ?? []).map((tag) => [tag.name, tag]));
  // Where the playing entry stands in its own day, counted in the order it was said.
  const playing = playingId === undefined ? undefined : entries.find((e) => e.id === playingId);
  const playingDay =
    playing === undefined ? undefined : localParts(playing.pinnedAt, playing.pinnedTz).date;
  const playingDayIds =
    playingDay === undefined ? [] : entriesOn(entries, playingDay, now).map((p) => p.entry.id);
  const playingPlace =
    playingDay === undefined || playingId === undefined
      ? undefined
      : t("deck.position", {
          position: playingDayIds.indexOf(playingId) + 1,
          count: playingDayIds.length,
          date: formatShortDate(playingDay, current.date, i18n.language),
        });
  const storedOf = (entry: (typeof entries)[number]): boolean => entry.audioStatus === "ready";
  /** What sharing or saving an entry's audio needs to know of it. */
  const audioOut = (entry: (typeof entries)[number]): AudioOut => ({
    id: entry.id,
    stored: storedOf(entry),
    title: entry.title,
    pinnedAt: entry.pinnedAt,
    pinnedTz: entry.pinnedTz,
  });
  /** What the player needs to know of each entry it is given. */
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const itemsFor = (ids: string[]): PlayItem[] =>
    ids.flatMap((id) => {
      const entry = byId.get(id);
      return entry === undefined
        ? []
        : [
            {
              id,
              stored: storedOf(entry),
              day: localParts(entry.pinnedAt, entry.pinnedTz).date,
              loudnessLufs: diary?.serverAudio[id]?.loudnessLufs ?? null,
              title: entry.title ?? t("day.untitled"),
              subtitle: `${formatShortDate(localParts(entry.pinnedAt, entry.pinnedTz).date, current.date, i18n.language)} · ${localParts(entry.pinnedAt, entry.pinnedTz).time}`,
            },
          ];
    });
  /** A tap on an entry: play from it; on the one in the player, stop it where it is or go on. */
  const playOrPause = (id: string): void => {
    // Asked of the player itself, not of this render: a row may hold an older handler.
    const player = getPlayerSnapshot();
    if (id !== player.entryId) play(itemsFor(queueFrom(entries, id, now)));
    else if (player.status === "paused") resume();
    else pause();
  };
  // While an entry is in front, playback ends with the entry being played.
  const hasFocus = focus !== undefined;
  useEffect(() => {
    setInFront(hasFocus);
    return () => setInFront(false);
  }, [hasFocus]);
  // The player asks here for the day that follows, when it is set to go on by itself.
  useEffect(() => {
    setFollowingDay((lastId) => {
      const day = dayAfter(entries, lastId, now);
      return day === undefined ? [] : itemsFor(dayQueue(entries, day, now));
    });
  });
  const focused = focus === undefined ? undefined : items.find((i) => i.key === focus.id);
  const latest = latestDayQueue(entries, now);
  const days = playableDays(entries, now);
  const nextDay = playingId === undefined ? undefined : dayAfter(entries, playingId, now);

  // The bottom edge is the deck's: its face goes on under the home indicator.
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["left", "right"]}>
      <TopBar />
      {items.length === 0 ? (
        <View className="flex-1 items-center justify-center px-8">
          <Text className="text-center text-muted">
            {diary === undefined ? "" : t("day.empty")}
          </Text>
        </View>
      ) : (
        <Timeline
          items={items}
          audio={audio}
          lengths={lengths}
          tags={tags}
          liveSince={live === undefined ? undefined : Date.parse(live.startedAt)}
          playingId={playingId}
          playState={
            playStatus === "idle" ? undefined : playStatus === "paused" ? "paused" : "playing"
          }
          liveId={live?.entryId}
          today={current.date}
          nowTime={current.time}
          hiddenId={focused?.kind === "entry" ? focus?.id : undefined}
          onPlay={playOrPause}
          onRefresh={() => syncAtOnce().then(tendCache)}
          onHold={(id, rect) => setFocus({ id, rect })}
        />
      )}
      {focus !== undefined && focused?.kind === "entry" ? (
        <EntryFocus
          placed={focused.placed}
          rect={focus.rect}
          durationMs={lengths.get(focus.id)}
          pending={audio.get(focus.id)?.state === "pending"}
          conflict={audio.get(focus.id)?.state === "conflict"}
          tags={focused.placed.entry.tags.flatMap((name) => tags.get(name) ?? [])}
          play={
            focus.id !== playingId || playStatus === "idle"
              ? undefined
              : playStatus === "paused"
                ? "paused"
                : "playing"
          }
          onPress={() => {
            // Brought to the front, an entry is listened to on its own: playback does not
            // go on to the next one. The one already in the player is paused or resumed.
            if (focus.id === getPlayerSnapshot().entryId) playOrPause(focus.id);
            else play(itemsFor([focus.id]), { alone: true });
          }}
          away={notPlayable(focus.id)}
          onShare={(wanted) => shareAudio(audioOut(focused.placed.entry), wanted)}
          onSave={(wanted) => saveAudio(audioOut(focused.placed.entry), wanted)}
          onEdit={() => {
            setFocus(undefined);
            router.push({ pathname: "/entry/[id]", params: { id: focus.id } });
          }}
          onDelete={() => {
            // After the entry has left the front; see `leaveThen` in the editor.
            setFocus(undefined);
            // An entry that is being played stops when it is deleted.
            if (focus.id === getPlayerSnapshot().entryId) stopPlayback();
            void act({ action: "deleteEntry", id: focus.id }).then(syncNow, () =>
              toast.error(t("failed.delete"), t("errors.generic")),
            );
          }}
          onClose={() => setFocus(undefined)}
        />
      ) : null}
      <Deck
        playingTitle={playing?.title ?? undefined}
        playingPlace={playingPlace}
        canPlay={latest.length > 0}
        onPlay={() => {
          // PLAY continues what was playing when the app was last closed, if that is still
          // there; otherwise it plays the latest day.
          const saved = savedPlayback();
          const items = saved === undefined ? [] : itemsFor(saved.ids);
          if (saved !== undefined && items.length === saved.ids.length)
            play(items, { index: saved.index, elapsedMs: saved.elapsedMs });
          else play(itemsFor(latest));
        }}
        onNextDay={
          nextDay === undefined ? undefined : () => play(itemsFor(dayQueue(entries, nextDay, now)))
        }
        onRandomDay={
          days.length === 0
            ? undefined
            : () => {
                const day = days[Math.floor(Math.random() * days.length)];
                if (day !== undefined) play(itemsFor(dayQueue(entries, day, now)));
              }
        }
      />
    </SafeAreaView>
  );
}
