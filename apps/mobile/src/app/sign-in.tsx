import { isPlainHttp, normalizeServerUrl } from "@repo/core";
import { AudioModule, requestRecordingPermissionsAsync } from "expo-audio";
import { Bell, Check, Mic, type LucideIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AppState,
  Image,
  KeyboardAvoidingView,
  Linking,
  PermissionsAndroid,
  Platform,
  View,
} from "react-native";
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { DiaryBackdrop } from "~/components/diary-backdrop";
import { Button } from "~/components/ui/button";
import { Field } from "~/components/ui/field";
import { Mono, Text } from "~/components/ui/text";
import { apiFor, attempt, CLIENT_VERSION } from "~/lib/api";
import { deviceName, devicePlatform } from "~/lib/device";
import { closeEngine } from "~/lib/engine";
import { tick } from "~/lib/haptics";
import { lastServerUrl, setSession, wasSignedOutByServer } from "~/lib/session";
import { usePalette } from "~/lib/theme";
import { reason, toast } from "~/lib/toast";

const SLIDES = ["about", "permissions", "server", "account"] as const;
type Slide = (typeof SLIDES)[number];
/** Room for the tallest slide (the first account, with three fields). */
const CARD_BOX = 440;
const CARD_SPRING = { damping: 20, stiffness: 260, mass: 0.7 } as const;

/** Android asks for notifications since version 13; before that they are simply allowed. */
const ASKS_FOR_NOTIFICATIONS = Platform.OS === "android" && Platform.Version >= 33;

type Grant = "unknown" | "granted" | "denied" | "blocked";

/**
 * What the app asks of the phone, asked here once, with the reason beside each: the
 * microphone, without which there is no diary, and notifications, which is how Android
 * shows a recording or playback that goes on with the screen off. Neither holds the way
 * forward: the microphone is asked for again at the first recording. iOS shows a recording
 * and playback without notifications, so there the row is not shown.
 */
function Permissions() {
  const { t } = useTranslation();
  const [microphone, setMicrophone] = useState<Grant>("unknown");
  const [notifications, setNotifications] = useState<Grant>(
    ASKS_FOR_NOTIFICATIONS ? "unknown" : "granted",
  );
  useEffect(() => {
    // Read now, and again whenever the app comes back: what was allowed in the phone's
    // settings meanwhile is shown as allowed.
    const read = (): void => {
      void AudioModule.getRecordingPermissionsAsync().then((p) => {
        if (p.granted) setMicrophone("granted");
      });
      if (ASKS_FOR_NOTIFICATIONS)
        void PermissionsAndroid.check("android.permission.POST_NOTIFICATIONS").then((ok) => {
          if (ok) setNotifications("granted");
        });
    };
    read();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => sub.remove();
  }, []);

  const askMicrophone = async (): Promise<void> => {
    // Refused for good: only the phone's settings can change it now.
    if (microphone === "blocked") return void Linking.openSettings();
    const p = await requestRecordingPermissionsAsync();
    setMicrophone(p.granted ? "granted" : p.canAskAgain ? "denied" : "blocked");
  };
  const askNotifications = async (): Promise<void> => {
    if (notifications === "blocked") return void Linking.openSettings();
    const answer = await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS");
    setNotifications(
      answer === "granted" ? "granted" : answer === "never_ask_again" ? "blocked" : "denied",
    );
  };
  return (
    <View className="gap-4">
      <Text className="font-bold text-title">{t("permissions.title")}</Text>
      <View className="gap-2">
        <Permission
          icon={Mic}
          name={t("permissions.microphone")}
          why={t("permissions.microphoneWhy")}
          grant={microphone}
          onAsk={() => void askMicrophone()}
        />
        {Platform.OS === "android" && (
          <Permission
            icon={Bell}
            name={t("permissions.notifications")}
            why={t("permissions.notificationsWhy")}
            grant={notifications}
            onAsk={() => void askNotifications()}
          />
        )}
      </View>
    </View>
  );
}

/** One thing the app asks for: what, why, and a key that becomes a tick once it is allowed. */
function Permission({
  icon: Icon,
  name,
  why,
  grant,
  onAsk,
}: {
  icon: LucideIcon;
  name: string;
  why: string;
  grant: Grant;
  onAsk: () => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  return (
    <View className="flex-row items-center gap-3 rounded-block border border-border bg-surface p-3">
      <Icon size={22} color={palette.ink} />
      <View className="min-w-0 flex-1">
        <Text className="font-semibold">{name}</Text>
        <Text className="text-caption text-muted">{why}</Text>
      </View>
      {/* One fixed place for the key and for the tick that replaces it. */}
      <View className="h-9 w-24 items-end justify-center">
        {grant === "granted" ? (
          <View className="flex-row items-center gap-1.5">
            <Check size={18} color={palette.ok} />
            <Text className="text-caption font-semibold" style={{ color: palette.ok }}>
              {t("permissions.allowed")}
            </Text>
          </View>
        ) : (
          <Button
            label={grant === "blocked" ? t("permissions.settings") : t("permissions.allow")}
            variant="accent"
            size="sm"
            onPress={() => {
              tick();
              onAsk();
            }}
          />
        )}
      </View>
    </View>
  );
}

type Server = { url: string; instanceId: string; version: string; needsSetup: boolean };

/**
 * Four slides on one card over a dimmed sketch of the diary: what the app is, what it asks
 * of the phone, the server's address, then the account (or the first account, when the
 * server has none).
 */
export default function SignInScreen() {
  const { t } = useTranslation();
  const [address, setAddress] = useState(lastServerUrl);
  const [server, setServer] = useState<Server | null>(null);
  /** A phone that has connected before starts at the address, which is already filled in. */
  const [slide, setSlide] = useState<Slide>(() => (lastServerUrl() === "" ? "about" : "server"));
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedOut] = useState(wasSignedOutByServer);

  const url = normalizeServerUrl(address);

  async function connect(): Promise<boolean> {
    setBusy(true);
    const api = apiFor(url);
    const health = await attempt((signal) => api.GET("/healthz", { signal }));
    const status = health.ok
      ? await attempt((signal) => api.GET("/api/v1/setup/status", { signal }))
      : health;
    setBusy(false);
    if (!health.ok || !status.ok || health.data.status !== "ok") {
      toast.error(t("failed.connect"), t("connect.unreachable"));
      return false;
    }
    setServer({
      url,
      instanceId: health.data.instanceId,
      version: health.data.version,
      needsSetup: status.data.needsSetup,
    });
    return true;
  }

  async function submit(target: Server) {
    setBusy(true);
    const api = apiFor(target.url);
    const device = { deviceName: deviceName(), platform: devicePlatform() };
    const result = target.needsSetup
      ? await attempt((signal) =>
          api.POST("/api/v1/setup/register", {
            body: { username, displayName, password, ...device },
            signal,
          }),
        )
      : await attempt((signal) =>
          api.POST("/api/v1/auth/login", { body: { username, password, ...device }, signal }),
        );
    setBusy(false);
    if (!result.ok) {
      toast.error(
        target.needsSetup ? t("failed.setup") : t("failed.signIn"),
        reason(result.code, {
          "auth.invalid_credentials": t("signIn.wrong"),
          "setup.done": t("setup.taken"),
          "request.invalid": target.needsSetup ? t("password.tooShort") : t("signIn.wrong"),
          "client.outdated": t("connect.outdated"),
        }),
      );
      if (result.code === "setup.done") setServer({ ...target, needsSetup: false });
      return;
    }
    const { token, me } = result.data;
    closeEngine();
    setSession({
      serverUrl: target.url,
      instanceId: target.instanceId,
      token,
      userId: me.user.id,
      username: me.user.username,
      displayName: me.user.displayName,
      role: me.user.role,
      mustChangePassword: me.user.mustChangePassword,
      maxUploadMb: me.limits.maxUploadMb,
      maxRecordingSeconds: me.limits.maxRecordingSeconds,
      limits: {
        titleMaxLength: me.limits.titleMaxLength,
        noteMaxLength: me.limits.noteMaxLength,
        tagMaxLength: me.limits.tagMaxLength,
        tagsPerEntry: me.limits.tagsPerEntry,
      },
    });
  }

  const next = async (): Promise<void> => {
    if (slide === "about") setSlide("permissions");
    else if (slide === "permissions") setSlide("server");
    else if (slide === "server") {
      if (await connect()) setSlide("account");
    } else if (server !== null) await submit(server);
  };
  const back = (): void => {
    setSlide(SLIDES[Math.max(0, SLIDES.indexOf(slide) - 1)] ?? "about");
  };
  const setup = server?.needsSetup === true;
  const canGoOn =
    slide === "about" ||
    slide === "permissions" ||
    (slide === "server" && url !== "") ||
    (slide === "account" && username !== "" && password !== "" && (!setup || displayName !== ""));

  // The card is as tall as its slide, and gets there with a spring.
  const cardHeight = useSharedValue(0);
  const [measured, setMeasured] = useState(false);
  const cardStyle = useAnimatedStyle(() => ({ height: cardHeight.get() }));

  return (
    <View className="flex-1 bg-surface">
      {/* Behind everything: the diary screen as a dimmed sketch. */}
      <DiaryBackdrop />

      <SafeAreaView className="flex-1">
        <KeyboardAvoidingView behavior="padding" className="flex-1 justify-center px-5">
          {/* A box as tall as the tallest slide, with the card in its middle: the card is as
              tall as what is on it and stays centred on the screen, growing and shrinking
              evenly from its middle when the slide changes. */}
          <View style={{ height: CARD_BOX }} className="justify-center">
            <Animated.View
              className="justify-end overflow-hidden rounded-card border border-border bg-card"
              style={[{ elevation: 12 }, measured ? cardStyle : null]}
            >
              <View
                className="p-5"
                onLayout={(e) => {
                  // The card's own border is outside what is measured here.
                  const h = e.nativeEvent.layout.height + 2;
                  cardHeight.set(measured ? withSpring(h, CARD_SPRING) : h);
                  setMeasured(true);
                }}
              >
                <Animated.View key={slide} entering={FadeIn.duration(180)}>
                  {slide === "about" ? (
                    <View className="items-center gap-4 pb-6 pt-8">
                      <Image
                        source={require("../../assets/icon.png") as number}
                        style={{ width: 112, height: 112 }}
                        accessibilityIgnoresInvertColors
                      />
                      <Text className="text-center font-bold text-display">{t("app.name")}</Text>
                      <Text className="text-center text-muted">{t("intro.body")}</Text>
                    </View>
                  ) : slide === "permissions" ? (
                    <Permissions />
                  ) : slide === "server" ? (
                    <View className="gap-4">
                      <Text className="font-bold text-title">{t("connect.title")}</Text>
                      {/* Said once, after the server signed this phone out, so it is not a mystery. */}
                      {signedOut ? (
                        <Text className="text-caption text-accent">{t("connect.signedOut")}</Text>
                      ) : null}
                      <Field
                        label={t("connect.address")}
                        value={address}
                        onChangeText={setAddress}
                        placeholder={t("connect.serverPlaceholder")}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        mono
                        hint={isPlainHttp(url) ? t("connect.notEncryptedShort") : undefined}
                        onSubmitEditing={() => void next()}
                      />
                    </View>
                  ) : (
                    <View className="gap-4">
                      <Text className="font-bold text-title">
                        {setup ? t("setup.title") : t("signIn.title")}
                      </Text>
                      <View className="gap-1">
                        <Field
                          label={t("signIn.username")}
                          value={username}
                          onChangeText={setUsername}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        {setup ? (
                          <Field
                            label={t("setup.displayName")}
                            value={displayName}
                            onChangeText={setDisplayName}
                          />
                        ) : null}
                        <Field
                          label={setup ? t("setup.password") : t("signIn.password")}
                          value={password}
                          onChangeText={setPassword}
                          secureTextEntry
                          autoCapitalize="none"
                          onSubmitEditing={() => void next()}
                        />
                      </View>
                    </View>
                  )}
                </Animated.View>

                {/* The keys stay where they are from slide to slide. */}
                <View className="flex-row gap-2 pt-3">
                  {slide === "about" ? null : (
                    <Button label={t("common.back")} variant="flat" onPress={back} />
                  )}
                  <View className="flex-1">
                    <Button
                      label={
                        slide === "about"
                          ? t("intro.start")
                          : slide === "server" || slide === "permissions"
                            ? t("intro.next")
                            : setup
                              ? t("setup.submit")
                              : t("signIn.submit")
                      }
                      variant="accent"
                      loading={busy}
                      disabled={!canGoOn}
                      fullWidth
                      onPress={() => void next()}
                    />
                  </View>
                </View>
                {/* Which of the slides this is. */}
                <View className="flex-row justify-center gap-1.5 pt-3">
                  {SLIDES.map((name) => (
                    <View
                      key={name}
                      className={
                        name === slide
                          ? "h-1.5 w-5 rounded-full bg-accent"
                          : "h-1.5 w-1.5 rounded-full bg-border"
                      }
                    />
                  ))}
                </View>
              </View>
            </Animated.View>
          </View>
        </KeyboardAvoidingView>

        <View className="items-center pb-3">
          <Mono className="text-[10px] text-on-record" style={{ opacity: 0.45 }}>
            {t("intro.footer", { version: CLIENT_VERSION })}
          </Mono>
        </View>
      </SafeAreaView>
    </View>
  );
}
