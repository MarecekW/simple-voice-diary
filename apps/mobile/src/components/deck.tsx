// The deck at the bottom of the diary, laid out like the transport of a
// hi-fi: a display window that is always there, and under it the keys, REC in the middle.
//
// Hold REC to record, let go to save. While a recording runs it is the only thing to do, so
// a panel rises over the lower part of the screen with the counter and the level meter, and
// the held key works like a joystick: left to the trash, up to the lock, right to the pencil.
// The three targets are drawn by the same code; one lights when the finger is on it, and
// letting go there does what it says. Once locked, the lock stays closed, the trash and the
// pencil can be pressed, and REC is Stop.
//
// The panel lies over the list; nothing under it moves.
import {
  CalendarArrowUp,
  Ellipsis,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  type LucideIcon,
} from "lucide-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Linking, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { formatDuration } from "@repo/core";
import { DeckDisplay, PlayCounter, PlaySegments } from "~/components/deck-display";
import {
  DISPLAY_TEXT,
  KEY,
  KEYS_HEIGHT,
  KEYS_TOP,
  Lamp,
  Legend,
  HifiBadge,
  REC,
  REC_BOTTOM,
} from "~/components/deck-parts";
import { RecordPanel } from "~/components/record-panel";
import { hardColors, hardSurface } from "~/components/ui/button";
import { Sheet } from "~/components/ui/sheet";
import { Mono, Text } from "~/components/ui/text";
import { Toggle } from "~/components/ui/toggle";
import { grip, tick } from "~/lib/haptics";
import { ONLY_BY_HOLD } from "~/lib/hold";
import {
  getPlayerHead,
  next,
  pause,
  previous,
  resume,
  setAutoplay,
  setAutoplayDays,
  stop,
  subscribePlayer,
} from "~/lib/player";
import {
  getRecordSnapshot,
  keyDown,
  keyMove,
  keyUp,
  subscribeRecord,
  type RecordHint,
} from "~/lib/record-controller";
import { setRecordQuality, useRecordQuality } from "~/lib/record-quality";
import { prepare, release } from "~/lib/recorder";
import { RADIUS, usePalette } from "~/lib/theme";

const SIDE = 16;

/** What the display says after something happened. While recording, the meter says it. */
const MESSAGES = {
  endedSaved: "record.endedSaved",
  tooShort: "record.tooShort",
  cancelled: "record.cancelled",
  permissionDenied: "record.permissionDenied",
  lowStorage: "record.lowStorage",
  failed: "errors.generic",
} as const satisfies Partial<Record<RecordHint, string>>;

/** What a field of the display shows when it has nothing to say: it never just goes blank. */
const EMPTY = "–";
/** The position field with nothing loaded, as a stereo shows it. */
const NO_TRACK = "0/00";

// Built once: the handlers only talk to the controller, which lives outside React.
const keyGesture = Gesture.Pan()
  .runOnJS(true)
  .shouldCancelWhenOutside(false)
  .onBegin(keyDown)
  .onUpdate((e) => keyMove(e.translationX, e.translationY))
  .onFinalize((_e, success) => keyUp(success));
// Held from the touch itself. Android's pan does that with no distance to travel; iOS's
// waits for the finger to move, so a still finger would never hold the key there.
const gesture =
  Platform.OS === "ios"
    ? keyGesture.manualActivation(true).onTouchesDown((_e, manager) => manager.activate())
    : keyGesture.minDistance(0);

/** A transport key: a neutral hard key with its symbol in colour and a small legend under it. */
function TransportKey({
  icon: Icon,
  color,
  legend,
  label,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  color: string;
  legend: string;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const palette = usePalette();
  const colors = hardColors("hard", palette);
  return (
    <View className="items-center gap-1" style={{ width: KEY.width, opacity: disabled ? 0.4 : 1 }}>
      <Pressable
        onPress={() => {
          // A finger that was on this key when REC went down: nothing plays into a recording.
          if (getRecordSnapshot().state.phase !== "idle") return;
          tick();
          onPress();
        }}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        {({ pressed }) => (
          <View
            style={[
              {
                width: KEY.width,
                height: KEY.height,
                alignItems: "center",
                justifyContent: "center",
              },
              ...(colors === undefined ? [] : hardSurface(colors, pressed)),
            ]}
          >
            <Icon size={18} color={color} fill={color} />
          </View>
        )}
      </Pressable>
      <Legend>{legend}</Legend>
    </View>
  );
}

/** How far up the finger goes from NEXT before BACK is lit: about onto the key above. */
const BACK_REACH = 30;
/** BACK stands this far above NEXT. */
const BACK_LIFT = KEY.height + 12;

/**
 * NEXT. A press goes on to the next entry. Held, a BACK key comes up above it; sliding up
 * onto it lights it, and letting go there goes back. Letting go anywhere else does nothing.
 */
function NextKey({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const [held, setHeld] = useState(false);
  const [armed, setArmed] = useState(false);
  const up = useSharedValue(0);
  useEffect(() => {
    up.set(withSpring(held ? 1 : 0, { damping: 20, stiffness: 260, mass: 0.7 }));
  }, [up, held]);
  const backStyle = useAnimatedStyle(() => ({
    opacity: up.get(),
    transform: [{ translateY: (1 - up.get()) * 10 }],
  }));
  const hold = Gesture.Pan()
    .runOnJS(true)
    .enabled(!disabled)
    .activateAfterLongPress(250)
    .minDistance(ONLY_BY_HOLD)
    .onStart(() => {
      grip();
      setHeld(true);
    })
    .onUpdate((e) => {
      const on = e.translationY <= -BACK_REACH;
      setArmed((was) => {
        if (on && !was) tick();
        return on;
      });
    })
    .onEnd((e) => {
      if (e.translationY <= -BACK_REACH) previous();
    })
    .onFinalize(() => {
      setHeld(false);
      setArmed(false);
    });
  const colors = hardColors("hard", palette);
  return (
    <View>
      {/* Always mounted and only faded in, never an entering or exiting view: such views,
          added inside a GestureDetector's view while the app unmounts their parent, make
          Fabric fail ("the specified child already has a parent"). */}
      <Animated.View
        pointerEvents="none"
        className="absolute left-0 items-center justify-center"
        style={[
          {
            top: -BACK_LIFT,
            width: KEY.width,
            height: KEY.height,
            borderRadius: RADIUS.block,
            borderWidth: 1,
            elevation: 10,
            backgroundColor: armed ? palette.infoSoft : palette.card,
            borderColor: armed ? palette.info : (colors?.edge ?? palette.border),
          },
          backStyle,
        ]}
        accessibilityLabel={t("deck.backLabel")}
      >
        <SkipBack size={18} color={palette.brand} fill={palette.brand} />
      </Animated.View>
      <GestureDetector gesture={hold}>
        <View>
          <TransportKey
            icon={SkipForward}
            color={palette.brand}
            legend={held ? t("deck.back") : t("deck.next")}
            label={t("deck.nextLabel")}
            disabled={disabled}
            onPress={next}
          />
        </View>
      </GestureDetector>
    </View>
  );
}

export function Deck({
  playingTitle,
  playingPlace,
  canPlay,
  playLabel,
  onPlay,
  onNextDay,
  onRandomDay,
}: {
  /** The name of the entry being played, for the display. */
  playingTitle: string | undefined;
  /** Which entry of its day is playing, and the day: "5/25 · Wed, Nov 11". */
  playingPlace: string | undefined;
  canPlay: boolean;
  /** What PLAY starts with nothing paused, in words. */
  playLabel: string;
  /** PLAY with nothing paused: what was found, or the latest day from its start. */
  onPlay: () => void;
  /** Play the day after the one being played. Unset when there is none, or nothing plays. */
  onNextDay: (() => void) | undefined;
  /** Play some day of the diary, picked at random. Unset for an empty diary. */
  onRandomDay: (() => void) | undefined;
}) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const palette = usePalette();
  const [menuOpen, setMenuOpen] = useState(false);
  const { state, hint, liveSince } = useSyncExternalStore(subscribeRecord, getRecordSnapshot);
  // Without the running position: the deck is not redrawn twenty times a second. The two
  // parts that do follow the position are small components of their own.
  const playback = useSyncExternalStore(subscribePlayer, getPlayerHead);
  /** The key is down or locked. Sound is only being captured once `liveSince` is set. */
  const recording = state.phase !== "idle";
  const live = recording && liveSince !== undefined;
  const quality = useRecordQuality();
  const holding = state.phase === "holding";
  const locked = state.phase === "locked";
  const playing = playback.status !== "idle";
  // An entry that could not be had is said for a few seconds, in amber, in the name's place.
  const missedNote =
    !recording && playback.missed !== undefined
      ? t(playback.missed.why === "offline" ? "deck.missed.offline" : "deck.missed.failed")
      : undefined;
  const message =
    recording || !(hint in MESSAGES) ? undefined : MESSAGES[hint as keyof typeof MESSAGES];

  // Keep a recorder ready while the screen is in front; let go of it in the background.
  useEffect(() => {
    void prepare();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void prepare();
      // Only when really in the background: a dialog or the notification shade is "inactive".
      else if (next === "background")
        void release().then(() => {
          // Back already, before it was let go of.
          if (AppState.currentState === "active") void prepare();
        });
    });
    return () => sub.remove();
  }, []);

  // What the display's lamp and word say. One fixed slot; only the word changes.
  const lamp = recording
    ? live
      ? { color: palette.record, word: t("status.recording") }
      : { color: palette.muted, word: t("status.starting") }
    : playback.status === "playing"
      ? { color: palette.ok, word: t("status.playing") }
      : playback.status === "paused"
        ? { color: palette.accent, word: t("status.paused") }
        : playback.status === "loading"
          ? {
              color: palette.muted,
              // Fetching the entry's copy: how far, instead of a bare LOAD.
              word:
                playback.fetched === undefined
                  ? t("status.loading")
                  : t("status.fetching", { percent: Math.round(playback.fetched * 100) }),
            }
          : { color: palette.muted, word: t("status.ready") };
  const recColors = hardColors("record", palette);

  return (
    // The face goes on under the home indicator; everything placed on it is placed in the
    // inner view, above that strip.
    <View className="border-t border-border bg-card" style={{ paddingBottom: insets.bottom }}>
      <View>
        {/* The display window, as on a stereo. Always here, always this size. First row: what
            the deck is doing. Second: the entry's name, with the whole width. Third: how far
            through the entry playback is, and its length. */}
        <DeckDisplay>
          <View className="flex-row items-center gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="h-5 flex-row items-center gap-2">
                <Lamp color={lamp.color} word={lamp.word} />
                <Text
                  {...DISPLAY_TEXT}
                  className="flex-1 text-caption text-muted"
                  numberOfLines={1}
                >
                  {playing ? (playingPlace ?? NO_TRACK) : NO_TRACK}
                </Text>
                {/* The speed, when it is not the normal one. It can be chosen before anything
                    plays, for what is played next. */}
                <Mono {...DISPLAY_TEXT} className="text-caption font-mono-medium text-accent">
                  {(playback.heldRate ?? playback.rate) !== 1
                    ? t("deck.rate", { rate: playback.heldRate ?? playback.rate })
                    : ""}
                </Mono>
              </View>
              <Text
                {...DISPLAY_TEXT}
                className={
                  missedNote !== undefined
                    ? "h-5 text-caption text-accent"
                    : playing
                      ? "h-5 font-medium"
                      : "h-5 text-caption text-muted"
                }
                numberOfLines={1}
              >
                {missedNote ??
                  (playing
                    ? (playingTitle ?? t("day.untitled"))
                    : message !== undefined
                      ? t(message)
                      : EMPTY)}
              </Text>
              {/* The microphone refused: the line is the way to the setting that allows it. */}
              {hint === "permissionDenied" && !playing && !recording ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={t("record.openSettings")}
                  className="absolute inset-0"
                  onPress={() => void Linking.openSettings()}
                />
              ) : null}
            </View>
            <PlayCounter />
          </View>
          <View className="h-4 flex-row items-center gap-2">
            {/* The badge takes its room from the bar, never from a text. */}
            <View className="flex-1 flex-row items-center">
              <HifiBadge />
              <PlaySegments color={lamp.color} />
            </View>
            <Mono
              {...DISPLAY_TEXT}
              className="w-12 text-right text-caption text-muted"
              style={{ lineHeight: 16 }}
            >
              {formatDuration(playing ? playback.durationMs : 0)}
            </Mono>
          </View>
        </DeckDisplay>

        {/* The keys. REC's place in the middle is kept free; the key itself is drawn last. */}
        <View
          className="flex-row items-start justify-between"
          style={{ height: KEYS_HEIGHT, paddingTop: KEYS_TOP, paddingHorizontal: SIDE }}
        >
          {/* One key for play and pause: it shows what a press will do. */}
          {playback.status === "playing" || playback.status === "loading" ? (
            <TransportKey
              icon={Pause}
              color={palette.accent}
              legend={t("deck.pause")}
              label={t("deck.pauseLabel")}
              disabled={false}
              onPress={pause}
            />
          ) : (
            <TransportKey
              icon={Play}
              color={palette.ok}
              legend={t("deck.play")}
              label={playback.status === "paused" ? t("deck.play") : playLabel}
              disabled={!canPlay && playback.status !== "paused"}
              onPress={playback.status === "paused" ? resume : onPlay}
            />
          )}
          <TransportKey
            icon={Square}
            color={palette.ink}
            legend={t("deck.stop")}
            label={t("deck.stopLabel")}
            disabled={!playing}
            onPress={stop}
          />
          <View style={{ width: REC.width }} />
          <NextKey disabled={!playing} />
          <TransportKey
            icon={Ellipsis}
            color={palette.ink}
            legend={t("deck.more")}
            label={t("deck.moreLabel")}
            disabled={false}
            onPress={() => setMenuOpen(true)}
          />
        </View>

        {/* More: a sheet as tall as what is on it. Its settings and actions are
            large, named, and always in the same place. */}
        <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t("deck.more")}>
          {/* Settings, not actions: each is ticked or not, and the sheet stays open. */}
          <View className="rounded-block border border-border bg-surface">
            <Toggle label={t("deck.autoplay")} on={playback.autoplay} onChange={setAutoplay} />
            {/* Only means something while entries follow one another. */}
            <Toggle
              label={t("deck.autoplayDays")}
              on={playback.autoplay && playback.autoplayDays}
              disabled={!playback.autoplay}
              onChange={setAutoplayDays}
            />
            <Toggle
              label={t("deck.recordHifi")}
              on={quality === "hifi"}
              // A recording keeps the quality it began with.
              disabled={recording}
              last
              onChange={(on) => setRecordQuality(on ? "hifi" : "voice")}
            />
          </View>

          <View className="flex-row gap-3">
            <SheetAction
              icon={CalendarArrowUp}
              color={palette.brand}
              label={t("deck.nextDay")}
              disabled={onNextDay === undefined}
              onPress={() => {
                setMenuOpen(false);
                onNextDay?.();
              }}
            />
            <SheetAction
              icon={Shuffle}
              color={palette.ok}
              label={t("deck.randomDay")}
              disabled={onRandomDay === undefined}
              onPress={() => {
                setMenuOpen(false);
                onRandomDay?.();
              }}
            />
          </View>
        </Sheet>

        {/* While recording: the panel, over everything but the key. */}
        {recording ? <RecordPanel state={state} liveSince={liveSince} lamp={lamp} /> : null}

        {/* REC: always in the same place, on top of whatever else is shown. */}
        <View
          className="absolute left-0 right-0 items-center gap-1"
          pointerEvents="box-none"
          style={{ bottom: REC_BOTTOM - 16 }}
        >
          <GestureDetector gesture={gesture}>
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={locked ? t("record.stop") : t("record.hold")}
              style={[
                {
                  width: REC.width,
                  height: REC.height,
                  alignItems: "center",
                  justifyContent: "center",
                },
                ...(recColors === undefined ? [] : hardSurface(recColors, holding)),
              ]}
            >
              {/* A dot means record; a square means stop. The key itself never changes. */}
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: locked ? 3 : 8,
                  backgroundColor: palette.onRecord,
                }}
              />
            </View>
          </GestureDetector>
          <View className="h-3 justify-center">
            <Legend>{locked ? t("deck.stop") : t("deck.rec")}</Legend>
          </View>
        </View>
      </View>
    </View>
  );
}

/** One action of the More sheet: a large hard key with its symbol in colour and its name. */
function SheetAction({
  icon: Icon,
  color,
  label,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  color: string;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const palette = usePalette();
  const colors = hardColors("hard", palette);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="flex-1"
      style={{ opacity: disabled ? 0.4 : 1 }}
    >
      {({ pressed }) => (
        <View
          className="min-h-24 grow items-center justify-center gap-2 px-2 py-3"
          style={colors === undefined ? undefined : hardSurface(colors, pressed)}
        >
          <Icon size={26} color={color} />
          <Text className="text-center text-caption font-semibold" numberOfLines={2}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
