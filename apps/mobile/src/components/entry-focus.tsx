// An entry brought to the front by a hold (as a held message is in a chat app): the list
// behind it darkens, the entry lifts off it and grows a little, and what can be done with
// it stands underneath. A tap anywhere else puts it back.
import { type PlacedEntry, type Tag } from "@repo/core";
import { Check, Download, Pencil, Share2, Trash2, X, type LucideIcon } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EntryRow, ROW_GAP, type RowRect } from "~/components/entry-row";
import { cardHeightFor } from "~/lib/card-room";
import { useTextScale } from "~/lib/text-scale";
import { RowHeight } from "~/components/row-height";
import { Button } from "~/components/ui/button";
import { ToastHost } from "~/components/ui/toast";
import { done, gone, tick } from "~/lib/haptics";
import type { Outcome } from "~/lib/share";
import { usePalette } from "~/lib/theme";
import { toast } from "~/lib/toast";

/** In front, a card is at least this tall: room to drag its playhead. */
const FOCUS_MIN_HEIGHT = 220;
const ACTIONS_HEIGHT = 64;
const SPRING = { damping: 20, stiffness: 260, mass: 0.7 } as const;
const LEAVE_MS = 170;

export function EntryFocus({
  placed,
  rect,
  durationMs,
  pending,
  conflict,
  tags,
  play,
  onPress,
  away,
  onShare,
  onSave,
  onEdit,
  onDelete,
  onClose,
}: {
  placed: PlacedEntry;
  /** Where the entry's row is in the list, so it rises from its own place. */
  rect: RowRect;
  durationMs: number | undefined;
  pending: boolean;
  conflict: boolean;
  tags: Tag[];
  play: "playing" | "paused" | undefined;
  /** A tap on the entry: play it, or pause it. */
  onPress: () => void;
  /** Its audio is not on the phone and cannot be fetched now: nothing to share or save. */
  away: boolean;
  /** Hand the audio over; `wanted` says whether the entry is still in front. */
  onShare: (wanted: () => boolean) => Promise<Outcome>;
  onSave: (wanted: () => boolean) => Promise<Outcome>;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  /** Delete asks for a second press. */
  const [confirming, setConfirming] = useState(false);

  const height = Math.max(
    FOCUS_MIN_HEIGHT,
    cardHeightFor(durationMs ?? 0, {
      hasTagLine: tags.length > 0 || placed.recordedLater,
      hasNote: placed.entry.note !== null,
      textScale: useTextScale(),
    }),
  );
  // It stays where it was if there is room; otherwise it moves just far enough to fit.
  const top = Math.max(
    insets.top + 8,
    Math.min(rect.y, window.height - insets.bottom - height - ROW_GAP - ACTIONS_HEIGHT - 16),
  );
  const rowHeight = useSharedValue(rect.height);
  const y = useSharedValue(rect.y);
  const lift = useSharedValue(1);
  // It rises and settles like a thing with a little weight, and goes back the way it came.
  useEffect(() => {
    rowHeight.set(withSpring(height + ROW_GAP, SPRING));
    y.set(withSpring(top, SPRING));
    lift.set(withSpring(1.02, SPRING));
  }, [height, top, rowHeight, y, lift]);
  const [leaving, setLeaving] = useState(false);
  /** Put back while a key was still fetching: what it was for no longer happens. */
  const inFront = useRef(true);
  const close = (): void => {
    if (leaving) return;
    inFront.current = false;
    setLeaving(true);
    rowHeight.set(withTiming(rect.height, { duration: LEAVE_MS }));
    y.set(withTiming(rect.y, { duration: LEAVE_MS }));
    lift.set(withTiming(1, { duration: LEAVE_MS }));
    setTimeout(onClose, LEAVE_MS);
  };
  const cardStyle = useAnimatedStyle(() => ({
    top: y.get(),
    height: rowHeight.get(),
    transform: [{ scale: lift.get() }],
  }));
  const actionsStyle = useAnimatedStyle(() => ({ top: y.get() + rowHeight.get() + 6 }));

  return (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={close}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Pressable
          className="flex-1"
          style={{ backgroundColor: palette.scrim }}
          accessibilityLabel={t("entry.close")}
          onPress={close}
        />
        <RowHeight.Provider value={rowHeight}>
          <Animated.View
            className="absolute"
            style={[{ left: rect.x, width: rect.width, paddingBottom: ROW_GAP }, cardStyle]}
          >
            <EntryRow
              placed={placed}
              height={height}
              durationMs={durationMs}
              pending={pending}
              conflict={conflict}
              tags={tags}
              play={play}
              enlarged
              onPress={onPress}
            />
          </Animated.View>
        </RowHeight.Provider>
        {/* Under the entry, not on it. */}
        {leaving ? null : (
          <Animated.View
            entering={FadeIn.delay(80).duration(160)}
            className="absolute flex-row items-start justify-end"
            style={[{ left: rect.x, width: rect.width, height: ACTIONS_HEIGHT }, actionsStyle]}
          >
            {/* An island of its own under the entry: square keys with a symbol each. */}
            <View
              className="flex-row gap-2 rounded-card border border-border bg-card p-2"
              style={{ elevation: 10 }}
            >
              <HandKey
                icon={Share2}
                variant="share"
                label={away ? t("entry.audioNotHere") : t("entry.share")}
                failure={t("failed.share")}
                disabled={away}
                act={() => onShare(() => inFront.current)}
              />
              <HandKey
                icon={Download}
                variant="save"
                label={away ? t("entry.audioNotHere") : t("entry.saveAudio")}
                failure={t("failed.save")}
                disabled={away}
                act={() => onSave(() => inFront.current)}
              />
              <Button
                icon={Pencil}
                variant="info"
                size="md"
                accessibilityLabel={t("entry.edit")}
                onPress={() => {
                  tick();
                  onEdit();
                }}
              />
              <Button
                // Destructive red from the start. The first press asks (the bin becomes a
                // tick); the second deletes.
                icon={confirming ? Check : Trash2}
                variant="danger"
                size="md"
                accessibilityLabel={confirming ? t("entry.deleteAgain") : t("entry.deleteShort")}
                onPress={() => {
                  if (confirming) {
                    gone();
                    onDelete();
                  } else {
                    tick();
                    setConfirming(true);
                  }
                }}
              />
            </View>
          </Animated.View>
        )}
        {/* Share and save can fail while this window is over the root's toasts. */}
        <ToastHost />
      </GestureHandlerRootView>
    </Modal>
  );
}

/** How long a key shows that what it was asked for could not be done. */
const REFUSED_MS = 1500;

/**
 * A key that hands the audio over. It shows that it is fetching, and answers where it was
 * pressed: a cross for a moment when the audio could not be had, with a toast saying why
 * under the title `failure`, and a saved file is felt.
 */
function HandKey({
  icon,
  variant,
  label,
  failure,
  disabled,
  act,
}: {
  icon: LucideIcon;
  variant: "share" | "save";
  label: string;
  failure: string;
  disabled: boolean;
  act: () => Promise<Outcome>;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "busy" | "refused">("idle");
  useEffect(() => {
    if (state !== "refused") return;
    const timer = setTimeout(() => setState("idle"), REFUSED_MS);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button
      icon={state === "refused" ? X : icon}
      variant={variant}
      size="md"
      loading={state === "busy"}
      disabled={disabled}
      accessibilityLabel={label}
      onPress={() => {
        if (state !== "idle") return;
        tick();
        setState("busy");
        const fail = (why: string): void => {
          toast.error(failure, why);
          setState("refused");
        };
        act()
          .then((outcome) => {
            if (outcome === "none") {
              fail(t("entry.audioNotHere"));
              return;
            }
            // Android's share sheet says the same whether something was sent or it was
            // closed, so only a save is confirmed.
            if (outcome === "done" && variant === "save") done();
            setState("idle");
          })
          .catch(() => fail(t("errors.generic")));
      }}
    />
  );
}
