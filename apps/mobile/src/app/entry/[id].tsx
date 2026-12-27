import {
  cleanLine,
  cleanNote,
  deviceZone,
  formatDuration,
  isStrongTagColor,
  localParts,
  normalizeTagName,
  PALE_TAG_COLORS,
  STRONG_TAG_COLORS,
  type Tag,
  tagDisplayName,
} from "@repo/core";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useRouter, useLocalSearchParams } from "expo-router";
import { X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { TAG_COLORS } from "~/components/entry-row";
import { Line, Panel } from "~/components/screen";
import { TopBar } from "~/components/top-bar";
import { Button } from "~/components/ui/button";
import { Sheet } from "~/components/ui/sheet";
import { Mono, Text } from "~/components/ui/text";
import { apiFor, attempt } from "~/lib/api";
import { formatDay, useNow } from "~/lib/dates";
import { lengthOf, useDiary, useSession } from "~/lib/diary";
import { textLimits } from "~/lib/session";
import { act, syncNow } from "~/lib/engine";
import { useIsDark, usePalette } from "~/lib/theme";
import { reason, toast } from "~/lib/toast";

type TagColor = (typeof PALE_TAG_COLORS)[number] | (typeof STRONG_TAG_COLORS)[number];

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
  const [newTag, setNewTag] = useState("");
  const [picked, setPicked] = useState<string | undefined>();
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
  const tagOf = (name: string): Tag =>
    diary?.tags.find((tag) => tag.name === name) ?? { name, displayName: name, color: null };
  const others = (diary?.tags ?? []).filter((tag) => !entry.tags.includes(tag.name));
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

  const tagsFull = entry.tags.length >= limits.tagsPerEntry;
  const addTag = (raw: string): void => {
    const display = tagDisplayName(cleanLine(raw)).slice(0, limits.tagMaxLength);
    if (display === "" || entry.tags.includes(normalizeTagName(display))) return;
    // The server takes so many tags on an entry and no more.
    if (entry.tags.length >= limits.tagsPerEntry) return;
    setNewTag("");
    void act({ action: "editEntry", id: entry.id, tagsAdd: [display] }).then(syncNow, () => {
      failed();
      // What was typed comes back, unless something new has been typed meanwhile.
      setNewTag((now) => (now === "" ? raw : now));
    });
  };
  const removeTag = (name: string): void => {
    void act({ action: "editEntry", id: entry.id, tagsRemove: [name] }).then(syncNow, failed);
    if (picked === name) setPicked(undefined);
  };
  /** A tag's colour belongs to the tag, not the entry; the server keeps it. */
  const colorTag = async (name: string, color: TagColor | null): Promise<void> => {
    if (session === null) return;
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).POST("/api/v1/tags/color", { body: { name, color }, signal }),
    );
    if (!result.ok) {
      toast.error(t("failed.tagColour"), reason(result.code));
      return;
    }
    await syncNow();
  };

  return (
    // Everything on the page saves itself, so Back and Done are the same.
    <SafeAreaView className="flex-1 bg-surface" edges={["left", "right"]}>
      <TopBar title={t(deleted ? "entry.title" : "entry.editTitle")} />
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <ScrollView contentContainerClassName="gap-3 p-4" keyboardShouldPersistTaps="handled">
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
            <View className="gap-3 p-3">
              {/* The entry's tags. A tap picks one, to give it a colour; the cross takes it off. */}
              <View className="min-h-8 flex-row flex-wrap items-center gap-2">
                {entry.tags.length === 0 ? (
                  <Text className="text-caption text-muted">{t("entry.noTags")}</Text>
                ) : null}
                {entry.tags.map((name) => {
                  const tag = tagOf(name);
                  const token = tag.color === null ? undefined : TAG_COLORS[tag.color];
                  return (
                    <View
                      key={name}
                      className="h-8 flex-row items-center rounded-full border pl-3"
                      style={{
                        backgroundColor: token === undefined ? palette.sunken : palette[token],
                        borderColor: picked === name ? palette.ink : palette.border,
                      }}
                    >
                      <Pressable
                        onPress={() => setPicked(picked === name ? undefined : name)}
                        accessibilityRole="button"
                        accessibilityLabel={t("entry.pickTag", { tag: tag.displayName })}
                      >
                        <Text
                          className="text-caption font-medium"
                          style={
                            isStrongTagColor(tag.color) ? { color: palette.onTagStrong } : undefined
                          }
                        >
                          {tag.displayName}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => removeTag(name)}
                        disabled={deleted}
                        accessibilityRole="button"
                        accessibilityLabel={t("entry.removeTag", { tag: tag.displayName })}
                        className="h-8 w-8 items-center justify-center"
                      >
                        <X
                          size={14}
                          color={isStrongTagColor(tag.color) ? palette.onTagStrong : palette.muted}
                        />
                      </Pressable>
                    </View>
                  );
                })}
              </View>

              {/* Colours for the picked tag: a pale row and a strong row. They are always
                  there, so picking a tag moves nothing. */}
              <View className="gap-2" style={{ opacity: picked === undefined ? 0.35 : 1 }}>
                {[PALE_TAG_COLORS, STRONG_TAG_COLORS].map((row, r) => (
                  <View key={r} className="h-9 flex-row items-center gap-2">
                    <Text className="w-16 text-caption text-muted">
                      {r === 0 ? t("entry.colourPale") : t("entry.colourStrong")}
                    </Text>
                    {row.map((color) => {
                      const current = picked !== undefined && tagOf(picked).color === color;
                      return (
                        <Pressable
                          key={color}
                          disabled={picked === undefined}
                          onPress={() => picked !== undefined && void colorTag(picked, color)}
                          accessibilityRole="button"
                          accessibilityLabel={t(`entry.colours.${color}`)}
                          className="h-8 w-8 rounded-control border"
                          style={{
                            backgroundColor: palette[TAG_COLORS[color] ?? "sunken"],
                            borderColor: current ? palette.ink : palette.border,
                            borderWidth: current ? 2 : 1,
                          }}
                        />
                      );
                    })}
                    {r === 0 ? (
                      <Pressable
                        disabled={picked === undefined}
                        onPress={() => picked !== undefined && void colorTag(picked, null)}
                        accessibilityRole="button"
                        accessibilityLabel={t("entry.colourNone")}
                        className="h-8 w-8 items-center justify-center rounded-control border border-border bg-card"
                      >
                        <X size={14} color={palette.muted} />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>

              <View className="flex-row items-center gap-2">
                <TextInput
                  value={newTag}
                  onChangeText={setNewTag}
                  onSubmitEditing={() => addTag(newTag)}
                  maxLength={limits.tagMaxLength}
                  editable={!deleted && !tagsFull}
                  autoCapitalize="none"
                  returnKeyType="done"
                  placeholder={t("entry.addTag")}
                  placeholderTextColor={palette.muted}
                  accessibilityLabel={t("entry.addTag")}
                  textAlignVertical="center"
                  style={{ includeFontPadding: false }}
                  className="h-11 flex-1 rounded-control border border-border bg-surface px-3 py-0 font-sans text-body text-ink"
                />
                <Button
                  label={t("entry.add")}
                  variant="hard"
                  size="md"
                  disabled={deleted || tagsFull || tagDisplayName(newTag) === ""}
                  onPress={() => addTag(newTag)}
                />
              </View>
              {tagsFull ? (
                <Text className="text-caption text-muted">
                  {t("entry.tagsFull", { count: limits.tagsPerEntry })}
                </Text>
              ) : null}

              {/* Tags used before: one tap puts one on this entry. */}
              {others.length > 0 ? (
                <View className="flex-row flex-wrap gap-2">
                  {others.slice(0, 12).map((tag) => (
                    <Pressable
                      key={tag.name}
                      disabled={deleted}
                      onPress={() => addTag(tag.displayName)}
                      accessibilityRole="button"
                      className="h-8 justify-center rounded-full border border-dashed border-border px-3"
                    >
                      <Text className="text-caption text-muted">{tag.displayName}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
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
        </ScrollView>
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
