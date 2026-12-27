import { cleanLine, cleanNote, deviceZone, formatDuration, localParts } from "@repo/core";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ScrollView } from "react-native";
import { KeyboardAvoidingView, Platform, TextInput, View } from "react-native";
import Animated, { useAnimatedRef, useScrollOffset } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { EntryTags } from "~/components/entry-tags";
import { Line, Panel } from "~/components/screen";
import { TopBar } from "~/components/top-bar";
import { Button } from "~/components/ui/button";
import { Sheet } from "~/components/ui/sheet";
import { Mono, Text } from "~/components/ui/text";
import { formatDay, useNow } from "~/lib/dates";
import { lengthOf, useDiary, useSession } from "~/lib/diary";
import { textLimits } from "~/lib/session";
import { act, syncNow } from "~/lib/engine";
import { useIsDark, usePalette } from "~/lib/theme";
import { toast } from "~/lib/toast";

/**
 * A text the user edits in place. It is saved a moment after the typing stops and when the
 * screen is left; there is no Save button to forget. Until the user types, it shows what is
 * stored and saves nothing: a screen that opens before its data has arrived must never write
 * an empty text over a real one.
 *
 * `stored` says what a draft becomes when it is saved (trimmed, say). The draft is compared
 * in that form, or a trailing space would look like an unsaved change for ever.
 */
function useSavedText(
  saved: string,
  stored: (draft: string) => string,
  save: (text: string) => void,
): [string, (text: string) => void] {
  const [draft, setDraft] = useState<string | undefined>();
  const latest = useRef({ draft, saved, stored, save });
  useEffect(() => {
    latest.current = { draft, saved, stored, save };
  });
  const unsaved = draft !== undefined && stored(draft) !== saved;
  useEffect(() => {
    if (!unsaved) return;
    const timer = setTimeout(() => {
      const now = latest.current;
      if (now.draft !== undefined) now.save(now.stored(now.draft));
    }, 700);
    return () => clearTimeout(timer);
  }, [unsaved, draft]);
  // Leaving the screen with the last change still waiting: save it now.
  useEffect(
    () => () => {
      const now = latest.current;
      if (now.draft !== undefined && now.stored(now.draft) !== now.saved)
        now.save(now.stored(now.draft));
    },
    [],
  );
  return [draft ?? saved, setDraft];
}

/** A name is stored without the spaces around it. */
const trimmed = (text: string): string => text.trim();
/** A note is stored as typed, unless it is nothing but space. */
const unlessBlank = (text: string): string => (text.trim() === "" ? "" : text);

/** One entry, opened with Edit on a held entry: its name, note, tags and times. */
export default function EntryScreen() {
  const router = useRouter();
  const page = useAnimatedRef<ScrollView>();
  const pageY = useScrollOffset(page);
  const { t, i18n } = useTranslation();
  const palette = usePalette();
  const session = useSession();
  const limits = textLimits(session);
  const diary = useDiary();
  const { id } = useLocalSearchParams<{ id: string }>();
  const entry = diary?.entries.find((e) => e.id === id);
  const audio = diary?.audio.find((a) => a.entryId === id);
  const length = lengthOf(diary, id);
  const now = useNow();
  /** iOS: the time being chosen in the sheet, before it is saved. */
  const [timeDraft, setTimeDraft] = useState<Date | undefined>();
  const dark = useIsDark();

  // A field whose change failed keeps what was typed, and tries again when the screen is left.
  const failed = (): void => toast.error(t("failed.edit"), t("errors.generic"));
  const [title, setTitle] = useSavedText(entry?.title ?? "", trimmed, (text) => {
    if (entry !== undefined)
      void act({
        action: "editEntry",
        id: entry.id,
        // Nothing the server would refuse (pasted text carries such marks unseen).
        fields: { title: text === "" ? null : cleanLine(text) },
      }).catch(failed);
  });
  const [note, setNote] = useSavedText(entry?.note ?? "", unlessBlank, (text) => {
    if (entry !== undefined)
      void act({
        action: "editEntry",
        id: entry.id,
        fields: { note: text === "" ? null : cleanNote(text) },
      }).catch(failed);
  });

  if (entry === undefined) {
    // Not there (yet, or any more): the way out is still on the page.
    return (
      <SafeAreaView className="flex-1 bg-surface" edges={["left", "right"]}>
        <TopBar title={t("entry.editTitle")} />
        <View className="flex-1" />
        <View className="border-t border-border bg-card px-4 py-3">
          <Button
            label={t("entry.done")}
            variant="accent"
            fullWidth
            onPress={() => router.back()}
          />
        </View>
        <SafeAreaView className="bg-card" edges={["bottom"]} />
      </SafeAreaView>
    );
  }

  const zone = deviceZone();
  const today = localParts(now, zone).date;
  const when = (iso: string, tz: string): string => {
    const parts = localParts(iso, tz);
    return `${formatDay(parts.date, today, i18n.language)} · ${parts.time}`;
  };
  const deleted = entry.deletedAt !== null;

  /** The pickers speak in this phone's time, so the entry now belongs to its zone. */
  const moveTo = (to: Date): void => {
    void act({
      action: "editEntry",
      id: entry.id,
      fields: { pinnedAt: to.toISOString(), pinnedTz: zone },
    }).then(syncNow, failed);
  };

  /**
   * Asks for a day and a time of day, and moves the entry there: Android's two dialogs, one
   * after the other; on iOS, which has no such dialog, its calendar and time in a sheet.
   */
  const changeTime = (): void => {
    const from = new Date(entry.pinnedAt);
    if (Platform.OS === "ios") {
      setTimeDraft(from);
      return;
    }
    DateTimePickerAndroid.open({
      value: from,
      mode: "date",
      onValueChange: (_dayEvent, day) => {
        DateTimePickerAndroid.open({
          value: from,
          mode: "time",
          is24Hour: true,
          onValueChange: (_timeEvent, time) => {
            const to = new Date(day);
            to.setHours(time.getHours(), time.getMinutes(), 0, 0);
            moveTo(to);
          },
        });
      },
    });
  };

  /**
   * Restoring happens after this screen has gone. Redrawing it in its other
   * state while it is on its way out makes React Native's renderer fail on Android ("the
   * specified child already has a parent").
   */
  const leaveThen = (action: { action: "restoreEntry"; id: string }): void => {
    router.back();
    setTimeout(
      () =>
        void act(action).then(syncNow, () => toast.error(t("failed.restore"), t("errors.generic"))),
      350,
    );
  };

  return (
    // Everything on the page saves itself, so Back and Done are the same.
    <SafeAreaView className="flex-1 bg-surface" edges={["left", "right"]}>
      <TopBar title={t(deleted ? "entry.title" : "entry.editTitle")} />
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <Animated.ScrollView
          ref={page}
          contentContainerClassName="gap-3 p-4"
          keyboardShouldPersistTaps="handled"
        >
          <Panel title={t("entry.name")}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              maxLength={limits.titleMaxLength}
              editable={!deleted}
              placeholder={t("day.untitled")}
              placeholderTextColor={palette.muted}
              accessibilityLabel={t("entry.name")}
              textAlignVertical="center"
              style={{ includeFontPadding: false }}
              className="h-12 px-3 py-0 font-sans text-body font-semibold text-ink"
            />
          </Panel>

          <Panel title={t("entry.note")}>
            <TextInput
              value={note}
              onChangeText={setNote}
              maxLength={limits.noteMaxLength}
              editable={!deleted}
              multiline
              textAlignVertical="top"
              placeholder={t("entry.notePlaceholder")}
              placeholderTextColor={palette.muted}
              accessibilityLabel={t("entry.note")}
              className="h-28 px-3 py-2.5 font-sans text-body text-ink"
            />
          </Panel>

          <Panel title={t("entry.tags")}>
            <EntryTags
              entry={entry}
              tags={diary?.tags ?? []}
              session={session}
              scroll={{ ref: page, y: pageY }}
            />
          </Panel>

          <Panel title={t("entry.details")}>
            {/* The entry's place in the diary can be moved: to when it happened, or ahead. */}
            <View className="h-12 flex-row items-center gap-3 border-b border-border pl-3 pr-2">
              <Text className="text-muted">{t("entry.when")}</Text>
              <Mono className="flex-1 text-right text-caption" numberOfLines={1}>
                {when(entry.pinnedAt, entry.pinnedTz)}
              </Mono>
              <Button
                label={t("entry.change")}
                variant="flat"
                size="sm"
                disabled={deleted}
                onPress={changeTime}
              />
            </View>
            <Line label={t("entry.recorded")} value={when(entry.recordedAt, entry.recordedTz)} />
            <Line
              label={t("entry.length")}
              value={length === undefined ? "–" : formatDuration(length)}
            />
            <Line
              label={t("entry.state")}
              last
              value={
                audio?.state === "conflict"
                  ? t("entry.conflict")
                  : entry.version === 0 || audio?.state === "pending"
                    ? t("entry.onDeviceOnly")
                    : entry.audioStatus === "processing"
                      ? t("entry.processing")
                      : entry.audioStatus === "failed"
                        ? t("entry.audioFailed")
                        : t("status.synced")
              }
            />
          </Panel>

          {/* Deleting is done from the list, by holding the entry. An entry opened from
              Recently deleted can be put back from here. */}
          {deleted ? (
            <Panel title={t("entry.inTrash")}>
              <View className="gap-3 p-3">
                <Button
                  label={t("entry.restore")}
                  variant="accent"
                  fullWidth
                  onPress={() => leaveThen({ action: "restoreEntry", id: entry.id })}
                />
                <Text className="text-caption text-muted">{t("entry.trashNote")}</Text>
              </View>
            </Panel>
          ) : null}
        </Animated.ScrollView>
        {/* A bar that does not scroll, under the thumb: everything above is saved as it is
            typed, so the one thing left to do is to say "done". */}
        <View className="border-t border-border bg-card px-4 py-3">
          <Button
            label={t("entry.done")}
            variant="accent"
            fullWidth
            onPress={() => router.back()}
          />
        </View>
      </KeyboardAvoidingView>
      {/* The strip under the home indicator, in the bar's colour. Outside the keyboard's
          room, so the bar sits right on top of a keyboard. */}
      <SafeAreaView className="bg-card" edges={["bottom"]} />
      <Sheet
        open={timeDraft !== undefined}
        onClose={() => setTimeDraft(undefined)}
        title={t("entry.when")}
      >
        {timeDraft === undefined ? null : (
          <>
            {/* The calendar has a width of its own; on a wide screen it stands in the middle. */}
            <View className="items-center">
              <DateTimePicker
                value={timeDraft}
                mode="datetime"
                display="inline"
                themeVariant={dark ? "dark" : "light"}
                accentColor={palette.accent}
                onValueChange={(_event, value) => setTimeDraft(value)}
              />
            </View>
            <Button
              label={t("entry.setTime")}
              variant="accent"
              fullWidth
              onPress={() => {
                const to = new Date(timeDraft);
                to.setSeconds(0, 0);
                moveTo(to);
                setTimeDraft(undefined);
              }}
            />
          </>
        )}
      </Sheet>
    </SafeAreaView>
  );
}
