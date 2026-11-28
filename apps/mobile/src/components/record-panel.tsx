// The panel that rises over the lower part of the screen while REC is held or locked: the
// counter and the level meter, and around the key the three targets it can be slid to.
import type { RecordState } from "@repo/core";
import { RECORD_GESTURE } from "@repo/core";
import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Lock,
  LockOpen,
  Pencil,
  Trash2,
  type LucideIcon,
} from "lucide-react-native";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";

import { REC, REC_BOTTOM } from "~/components/deck-parts";
import { RecordReadout } from "~/components/record-readout";
import { cancelRecording, stopAndName } from "~/lib/record-controller";
import { usePalette } from "~/lib/theme";

const TARGET = 44;
const ARROW = 20;
/** The panel that rises while recording. */
const PANEL_HEIGHT = 320;
/** Where the targets stand, from the middle of the key. A finger lights one as it touches it. */
const REACH_UP = RECORD_GESTURE.lockTargetAt;
const REACH_SIDE = RECORD_GESTURE.sideTargetAt;
/** The arrows stand in the middle of the gap between the key's edge and a target's edge. */
const ARROW_SIDE = (REC.width / 2 + REACH_SIDE - TARGET / 2) / 2;
const ARROW_UP = (REC.height / 2 + REACH_UP - TARGET / 2) / 2;

/**
 * Somewhere to slide to while REC is held: a square with an arrow leading to it. The trash,
 * the lock and the pencil are the same thing in three directions, so they are drawn by the
 * same code.
 */
function SlideTarget({
  icon: Icon,
  armed,
  fill,
  edge,
  onFill,
  label,
  onPress,
}: {
  icon: LucideIcon;
  armed: boolean;
  fill: string;
  edge: string;
  onFill: string;
  label: string;
  /** Set when the target can be pressed (the trash and the pencil, once the recording is locked). */
  onPress?: (() => void) | undefined;
}) {
  const palette = usePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={onPress === undefined}
      accessibilityRole={onPress === undefined ? "image" : "button"}
      accessibilityLabel={label}
      className="items-center justify-center rounded-block border"
      style={{
        width: TARGET,
        height: TARGET,
        backgroundColor: armed ? fill : palette.card,
        borderColor: armed ? edge : palette.wallEdge,
      }}
    >
      <Icon size={22} color={armed ? onFill : palette.ink} />
    </Pressable>
  );
}

/**
 * Something placed in the recording panel by where its middle is, measured from the middle
 * of the REC key: the targets one reach away, the arrows half-way to them.
 */
function Around({
  dx,
  dy,
  size,
  children,
}: {
  dx: number;
  dy: number;
  size: number;
  children: ReactNode;
}) {
  return (
    // A full-width row centred on the key, and the thing moved sideways within it: the
    // panel's own padding then has no say in where "the middle" is.
    <View
      pointerEvents="box-none"
      className="absolute left-0 right-0 items-center"
      style={{ height: size, bottom: REC_BOTTOM + REC.height / 2 + dy - size / 2 }}
    >
      <View
        pointerEvents="box-none"
        className="items-center justify-center"
        style={{ width: size, height: size, transform: [{ translateX: dx }] }}
      >
        {children}
      </View>
    </View>
  );
}

export function RecordPanel({
  state,
  liveSince,
  lamp,
}: {
  state: RecordState;
  liveSince: number | undefined;
  lamp: { color: string; word: string };
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const holding = state.phase === "holding";
  const locked = state.phase === "locked";
  return (
    <Animated.View
      entering={FadeInDown.duration(160)}
      exiting={FadeOutDown.duration(120)}
      className="absolute bottom-0 left-0 right-0 border-t border-border bg-card px-4 pt-3"
      style={{ height: PANEL_HEIGHT }}
    >
      <RecordReadout liveSince={liveSince} lamp={lamp} />

      {/* Three targets around the key: the lock above, the trash to the left, the pencil
          to the right. A finger that slides onto one lights it, and letting go there
          does what it says. While the key is held, an arrow stands half-way to each.
          Once locked, the arrows go and the trash and the pencil can be pressed. */}
      <Around dx={0} dy={REACH_UP} size={TARGET}>
        <SlideTarget
          icon={locked ? Lock : LockOpen}
          armed={locked || state.lockArmed}
          // Red like REC: locked means the recording goes on.
          fill={palette.record}
          edge={palette.recordEdge}
          onFill={palette.onRecord}
          label={locked ? t("record.lockedLabel") : t("record.lockLabel")}
        />
      </Around>
      <Around dx={-REACH_SIDE} dy={0} size={TARGET}>
        <SlideTarget
          icon={Trash2}
          armed={state.cancelArmed}
          fill={palette.record}
          edge={palette.recordEdge}
          onFill={palette.onRecord}
          label={t("record.discard")}
          // Locked: one press throws the recording away.
          onPress={locked ? cancelRecording : undefined}
        />
      </Around>
      <Around dx={REACH_SIDE} dy={0} size={TARGET}>
        <SlideTarget
          icon={Pencil}
          armed={state.editArmed}
          fill={palette.infoSoft}
          edge={palette.info}
          onFill={palette.info}
          label={t("record.saveAndName")}
          onPress={locked ? stopAndName : undefined}
        />
      </Around>
      {holding ? (
        <>
          <Around dx={0} dy={ARROW_UP} size={ARROW}>
            <ChevronUp size={18} color={palette.muted} />
          </Around>
          <Around dx={-ARROW_SIDE} dy={0} size={ARROW}>
            <ChevronLeft size={18} color={palette.muted} />
          </Around>
          <Around dx={ARROW_SIDE} dy={0} size={ARROW}>
            <ChevronRight size={18} color={palette.muted} />
          </Around>
        </>
      ) : null}
    </Animated.View>
  );
}
