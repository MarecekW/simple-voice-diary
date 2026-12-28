// The tags of one entry, a row each: its colour, its name and the cross that takes it off. A tap
// opens the tag's colours right under it, a hold lifts the row to another place: the first tag
// with a colour gives it to the card. Then the way to add one: typed, or a known one tapped.
import {
  cleanLine,
  inOrder,
  isStrongTagColor,
  moved,
  normalizeTagName,
  PALE_TAG_COLORS,
  STRONG_TAG_COLORS,
  tagDisplayName,
  tagsLike,
  type Entry,
  type Tag,
  type TagColor,
} from "@repo/core";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, GripVertical, Plus, X } from "lucide-react-native";
import { useState, type ReactNode, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, TextInput, View } from "react-native";
import Animated, { useAnimatedStyle, withTiming, type SharedValue } from "react-native-reanimated";

import { TAG_COLORS } from "~/components/entry-row";
import { TagDot } from "~/components/tag-dot";
import { Button, BUTTON_SIZES } from "~/components/ui/button";
import { DragHold, DragRow, useDragList, type PageScroll } from "~/components/ui/drag-list";
import { Fold, FOLD_MS } from "~/components/ui/fold";
import { Text } from "~/components/ui/text";
import { readDiaryAgain } from "~/lib/diary";
import { act, syncNow } from "~/lib/engine";
import { tick } from "~/lib/haptics";
import type { Session } from "~/lib/session";
import { textLimits } from "~/lib/session";
import { tagPaints } from "~/lib/tag-paints";
import { usePalette } from "~/lib/theme";
import { reason, toast } from "~/lib/toast";

/** The known tags offered at once; typing finds the others. */
const OFFERED = 12;

export function EntryTags({
  entry,
  tags,
  session,
  scroll,
}: {
  entry: Entry;
  tags: readonly Tag[];
  session: Session | null;
  scroll: PageScroll;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const limits = textLimits(session);
  const [newTag, setNewTag] = useState("");
  const [opened, setOpened] = useState<string | undefined>();
  /** Being taken off: their rows slide shut, and stay so until the entry no longer has them. */
  const [leaving, setLeaving] = useState<readonly string[]>([]);
  /** Here since the page opened: these did not slide in. */
  const [first, setFirst] = useState<readonly string[]>(entry.tags);
  const has = (name: string): boolean => entry.tags.includes(name);
  if (!leaving.every(has)) setLeaving(leaving.filter(has));
  if (!first.every(has)) setFirst(first.filter(has));
  const client = useQueryClient();
  const [paints] = useState(() =>
    tagPaints(client, session, (code) => {
      toast.error(t("failed.tagColour"), reason(code));
    }),
  );
  const painted = useSyncExternalStore(paints.subscribe, paints.now);
  const tagOf = (name: string): Tag => {
    const tag = tags.find((known) => known.name === name) ?? {
      name,
      displayName: name,
      color: null,
    };
    const color = painted.get(name);
    return color === undefined ? tag : { ...tag, color };
  };
  const deleted = entry.deletedAt !== null;
  const full = entry.tags.length >= limits.tagsPerEntry;
  const others = tags.filter((tag) => !entry.tags.includes(tag.name));
  const failed = (): void => toast.error(t("failed.edit"), t("errors.generic"));

  /** An order just given, shown until the diary has been read with it. */
  const [given, setGiven] = useState<readonly string[] | undefined>();
  const shown = given === undefined ? entry.tags : inOrder(entry.tags, given);
  const reorder = (order: string[]): void => {
    setGiven(order);
    void act({ action: "editEntry", id: entry.id, tagsOrder: order })
      .then(() => {
        void syncNow();
        return readDiaryAgain(client);
      }, failed)
      .finally(() => setGiven((now) => (now === order ? undefined : now)));
  };
  const list = useDragList({
    keys: shown,
    disabled: deleted,
    open: opened,
    scroll,
    onLift: () => setOpened(undefined),
    onOrder: (order) => {
      // Drawn anew, and already here.
      setFirst(entry.tags);
      reorder(order);
    },
  });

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
    setLeaving((now) => [...now, name]);
    setTimeout(() => {
      setOpened((now) => (now === name ? undefined : now));
      void act({ action: "editEntry", id: entry.id, tagsRemove: [name] }).then(syncNow, () => {
        failed();
        setLeaving((now) => now.filter((other) => other !== name));
      });
    }, FOLD_MS);
  };

  return (
    <View>
      {entry.tags.length === 0 ? (
        <Text className="px-3 py-3 text-caption text-muted">{t("entry.noTags")}</Text>
      ) : null}
      {shown.map((name, index) => (
        <DragRow
          key={`${String(list.turn)} ${name}`}
          list={list}
          index={index}
          isLifted={list.lifted === name}
        >
          <Fold open={!leaving.includes(name)} still={first.includes(name)}>
            <TagRow
              tag={tagOf(name)}
              open={opened === name}
              disabled={deleted}
              movable={!deleted && shown.length > 1}
              drawn={list.foldOf(name)}
              hold={(header) => (
                <DragHold list={list} rowKey={name} index={index}>
                  {header}
                </DragHold>
              )}
              onOpen={() => {
                tick();
                setOpened((now) => (now === name ? undefined : name));
              }}
              onMove={(by) => {
                if (index + by >= 0 && index + by < shown.length)
                  reorder(moved(shown, index, index + by));
              }}
              onRemove={() => remove(name)}
              onPaint={(color) => {
                tick();
                void paints.paint(name, color);
              }}
            />
          </Fold>
        </DragRow>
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
  open,
  disabled,
  movable,
  drawn,
  hold,
  onOpen,
  onMove,
  onRemove,
  onPaint,
}: {
  tag: Tag;
  open: boolean;
  disabled: boolean;
  movable: boolean;
  drawn: SharedValue<number> | undefined;
  /** Wraps the part of the row that lifts it when held. */
  hold: (header: ReactNode) => ReactNode;
  onOpen: () => void;
  /** One place up (-1) or down (1), for a screen reader. */
  onMove: (by: -1 | 1) => void;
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
    <View>
      {hold(
        <View className="flex-row border-b border-border">
          <Pressable
            onPress={onOpen}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={t("entry.pickTag", {
              tag: tag.displayName,
              colour: t(`entry.colours.${tag.color ?? "none"}` as "entry.colours.none"),
            })}
            className="min-h-12 flex-1 flex-row items-center gap-3 pl-3 pr-2"
            accessibilityActions={
              movable
                ? [
                    { name: "up", label: t("entry.moveUp") },
                    { name: "down", label: t("entry.moveDown") },
                  ]
                : []
            }
            onAccessibilityAction={(e) => onMove(e.nativeEvent.actionName === "up" ? -1 : 1)}
            style={face}
          >
            {/* Says that the rows can be moved; the whole row is what is held. */}
            {movable ? (
              <View className="-ml-1 -mr-1.5">
                <GripVertical size={16} color={palette.muted} />
              </View>
            ) : null}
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
        </View>,
      )}
      <Fold open={open && !disabled} drawn={drawn}>
        <View className="gap-2 border-b border-border px-3 pb-3 pt-2">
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
            <Text className="text-caption font-medium">{t("entry.colours.none")}</Text>
          </Pressable>
        </View>
      </Fold>
    </View>
  );
}
