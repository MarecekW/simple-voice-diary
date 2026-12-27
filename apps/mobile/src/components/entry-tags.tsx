// The tags of one entry, a row each: its colour, its name and the cross that takes it off. A tap
// opens the tag's colours right under it. Then the way to add one: typed, or a known one tapped.
import {
  cleanLine,
  isStrongTagColor,
  normalizeTagName,
  PALE_TAG_COLORS,
  STRONG_TAG_COLORS,
  tagDisplayName,
  tagsLike,
  type Entry,
  type Tag,
} from "@repo/core";
import { Check, ChevronDown, Plus, X } from "lucide-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, TextInput, View } from "react-native";
import Animated, { useAnimatedStyle, withTiming } from "react-native-reanimated";

import { TAG_COLORS } from "~/components/entry-row";
import { TagDot } from "~/components/tag-dot";
import { Button, BUTTON_SIZES } from "~/components/ui/button";
import { Fold, FOLD_MS } from "~/components/ui/fold";
import { Text } from "~/components/ui/text";
import { apiFor, attempt } from "~/lib/api";
import { act, syncNow } from "~/lib/engine";
import { tick } from "~/lib/haptics";
import type { Session } from "~/lib/session";
import { textLimits } from "~/lib/session";
import { usePalette } from "~/lib/theme";
import { reason, toast } from "~/lib/toast";

type TagColor = (typeof PALE_TAG_COLORS)[number] | (typeof STRONG_TAG_COLORS)[number];
/** The known tags offered at once; typing finds the others. */
const OFFERED = 12;

export function EntryTags({
  entry,
  entries,
  tags,
  session,
}: {
  entry: Entry;
  entries: readonly Entry[];
  tags: readonly Tag[];
  session: Session | null;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const limits = textLimits(session);
  const [newTag, setNewTag] = useState("");
  const [opened, setOpened] = useState<string | undefined>();
  const [leaving, setLeaving] = useState<string | undefined>();
  const [first] = useState(entry.tags);
  /** A colour just picked, shown until the server's answer has come back with the diary. */
  const [chosen, setChosen] = useState<{ name: string; color: TagColor | null } | undefined>();
  const stored = (name: string): Tag =>
    tags.find((tag) => tag.name === name) ?? { name, displayName: name, color: null };
  if (chosen !== undefined && stored(chosen.name).color === chosen.color) setChosen(undefined);
  const tagOf = (name: string): Tag =>
    chosen?.name === name ? { ...stored(name), color: chosen.color } : stored(name);
  const deleted = entry.deletedAt !== null;
  const full = entry.tags.length >= limits.tagsPerEntry;
  const others = tags.filter((tag) => !entry.tags.includes(tag.name));
  const failed = (): void => toast.error(t("failed.edit"), t("errors.generic"));

  const add = (raw: string): void => {
    const display = tagDisplayName(cleanLine(raw)).slice(0, limits.tagMaxLength);
    // The server takes so many tags on an entry and no more.
    if (display === "" || entry.tags.includes(normalizeTagName(display)) || full) return;
    setNewTag("");
    void act({ action: "editEntry", id: entry.id, tagsAdd: [display] }).then(syncNow, () => {
      failed();
      // What was typed comes back, unless something new has been typed meanwhile.
      setNewTag((now) => (now === "" ? raw : now));
    });
  };
  const remove = (name: string): void => {
    tick();
    setLeaving(name);
    setTimeout(() => {
      void act({ action: "editEntry", id: entry.id, tagsRemove: [name] })
        .then(syncNow, failed)
        .finally(() => setLeaving(undefined));
      setOpened((now) => (now === name ? undefined : now));
    }, FOLD_MS);
  };
  /** A tag's colour belongs to the tag, not the entry; the server keeps it. */
  const paint = async (name: string, color: TagColor | null): Promise<void> => {
    if (session === null) return;
    tick();
    setChosen({ name, color });
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).POST("/api/v1/tags/color", { body: { name, color }, signal }),
    );
    if (!result.ok) {
      setChosen(undefined);
      toast.error(t("failed.tagColour"), reason(result.code));
      return;
    }
    await syncNow();
  };

  return (
    <View>
      {entry.tags.length === 0 ? (
        <Text className="px-3 py-3 text-caption text-muted">{t("entry.noTags")}</Text>
      ) : null}
      {entry.tags.map((name) => (
        <Fold key={name} open={leaving !== name} still={first.includes(name)}>
          <TagRow
            tag={tagOf(name)}
            uses={entries.filter((e) => e.deletedAt === null && e.tags.includes(name)).length}
            open={opened === name}
            disabled={deleted}
            onOpen={() => {
              tick();
              setOpened(opened === name ? undefined : name);
            }}
            onRemove={() => remove(name)}
            onPaint={(color) => void paint(name, color)}
          />
        </Fold>
      ))}
      <View className="gap-2.5 p-3">
        <View className="flex-row items-center gap-2">
          <TextInput
            value={newTag}
            onChangeText={setNewTag}
            onSubmitEditing={() => add(newTag)}
            maxLength={limits.tagMaxLength}
            editable={!deleted && !full}
            autoCapitalize="none"
            returnKeyType="done"
            placeholder={t("entry.addTag")}
            placeholderTextColor={palette.muted}
            accessibilityLabel={t("entry.addTag")}
            textAlignVertical="center"
            style={{ includeFontPadding: false, height: BUTTON_SIZES.md.height }}
            className="flex-1 rounded-control border border-border bg-surface px-3 py-0 font-sans text-body text-ink"
          />
          <Button
            label={t("entry.add")}
            variant="hard"
            size="md"
            disabled={deleted || full || tagDisplayName(newTag) === ""}
            onPress={() => add(newTag)}
          />
        </View>
        {full ? (
          <Text className="text-caption text-muted">
            {t("entry.tagsFull", { count: limits.tagsPerEntry })}
          </Text>
        ) : (
          <View className="flex-row flex-wrap gap-2">
            {tagsLike(others, newTag)
              .slice(0, OFFERED)
              .map((tag) => (
                <Pressable
                  key={tag.name}
                  disabled={deleted}
                  onPress={() => {
                    tick();
                    add(tag.displayName);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t("entry.addThis", { tag: tag.displayName })}
                  className="min-h-9 flex-row items-center gap-1.5 rounded-full border border-border px-3"
                  style={({ pressed }) => ({
                    backgroundColor: pressed ? palette.border : palette.card,
                  })}
                >
                  <TagDot tag={tag} />
                  <Text className="text-caption font-medium">{tag.displayName}</Text>
                  <Plus size={13} color={palette.muted} />
                </Pressable>
              ))}
          </View>
        )}
      </View>
    </View>
  );
}

function TagRow({
  tag,
  uses,
  open,
  disabled,
  onOpen,
  onRemove,
  onPaint,
}: {
  tag: Tag;
  /** How many entries have it: they all take the colour. */
  uses: number;
  open: boolean;
  disabled: boolean;
  onOpen: () => void;
  onRemove: () => void;
  onPaint: (color: TagColor | null) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const token = tag.color === null ? undefined : TAG_COLORS[tag.color];
  const turn = useAnimatedStyle(() => ({
    transform: [{ rotate: withTiming(open ? "180deg" : "0deg", { duration: FOLD_MS }) }],
  }));
  const face = ({ pressed }: { pressed: boolean }) => ({
    backgroundColor: pressed ? palette.sunken : undefined,
  });
  return (
    <View className="border-b border-border">
      <View className="flex-row">
        <Pressable
          onPress={onOpen}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={t("entry.pickTag", { tag: tag.displayName })}
          className="min-h-12 flex-1 flex-row items-center gap-3 pl-3 pr-2"
          style={face}
        >
          <View
            className="h-6 w-6 items-center justify-center overflow-hidden rounded-control border border-wall-edge"
            style={{ backgroundColor: token === undefined ? palette.card : palette[token] }}
          >
            {/* No colour: a line across, so it is not taken for a white one. */}
            {token === undefined ? (
              <View
                className="h-px w-9 bg-wall-edge"
                style={{ transform: [{ rotate: "-45deg" }] }}
              />
            ) : null}
          </View>
          <Text className="flex-1 font-semibold" numberOfLines={1}>
            {tag.displayName}
          </Text>
          <Animated.View style={turn}>
            <ChevronDown size={18} color={palette.muted} />
          </Animated.View>
        </Pressable>
        <Pressable
          onPress={onRemove}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={t("entry.removeTag", { tag: tag.displayName })}
          className="w-12 items-center justify-center border-l border-border"
          style={face}
        >
          <X size={16} color={palette.muted} />
        </Pressable>
      </View>
      <Fold open={open}>
        <View className="gap-2 px-3 pb-3 pt-1">
          <Text className="text-caption text-muted">{t("entry.coloursAll", { count: uses })}</Text>
          {[PALE_TAG_COLORS, STRONG_TAG_COLORS].map((row) => (
            <View key={row[0]} className="flex-row gap-2">
              {row.map((color) => {
                const is = tag.color === color;
                return (
                  <Pressable
                    key={color}
                    onPress={() => onPaint(color)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: is }}
                    accessibilityLabel={t(`entry.colours.${color}`)}
                    className="h-11 flex-1 items-center justify-center rounded-control"
                    style={{
                      backgroundColor: palette[TAG_COLORS[color] ?? "sunken"],
                      borderColor: is ? palette.ink : palette.border,
                      borderWidth: is ? 2 : 1,
                    }}
                  >
                    {is ? (
                      <Check
                        size={18}
                        strokeWidth={3}
                        color={isStrongTagColor(color) ? palette.onTagStrong : palette.ink}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
          <Pressable
            onPress={() => onPaint(null)}
            accessibilityRole="button"
            accessibilityState={{ selected: tag.color === null }}
            className="min-h-11 flex-row items-center justify-center gap-2 rounded-control"
            style={{
              borderColor: tag.color === null ? palette.ink : palette.border,
              borderWidth: tag.color === null ? 2 : 1,
            }}
          >
            {tag.color === null ? <Check size={18} strokeWidth={3} color={palette.ink} /> : null}
            <Text className="text-caption font-medium">{t("entry.colourNone")}</Text>
          </Pressable>
        </View>
      </Fold>
    </View>
  );
}
