// Before the diary: the slides on one card (what the app is, the microphone, the server's address,
// then the account, or the first account when the server has none), and the temporary password
// replaced before the diary opens.
import { clsx } from "clsx";
import { Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import mark from "../assets/app-mark.png";
import type { ServerFound } from "../generated/ServerFound";
import { useAppState } from "../lib/app-state";
import { core } from "../lib/ipc";
import { microphoneSettings, open } from "../lib/system";
import { toast } from "../lib/toast";
import { dragRegion } from "../ui/drag-region";
import { Chip, Field, Key } from "../ui/kit";
import { DiaryBackdrop } from "./backdrop";
import { passwordProblem, signInProblem } from "./password-problem";

const SLIDES = ["about", "microphone", "server", "account"] as const;
type Slide = (typeof SLIDES)[number];

/** Whether a typed address can be tried: anything but blanks and slashes. */
function canTry(address: string): boolean {
  return address.trim().replace(/\/+$/, "") !== "";
}

function Card({ children, lifted = true }: { children: React.ReactNode; lifted?: boolean }) {
  return (
    <div
      className={clsx(
        "relative flex w-[380px] flex-col gap-3.5 rounded-card border border-border bg-card p-5",
        // Lifted off the dimmed diary behind it.
        lifted && "shadow-[0_10px_48px_rgba(0,0,0,0.35)]",
      )}
    >
      {children}
    </div>
  );
}

export function SignIn() {
  const { t } = useTranslation();
  const lastServer = useAppState((s) => s.prefs.lastServer);
  const permission = useAppState((s) => s.permission);
  const platform = useAppState((s) => s.platform);
  const signedOutByServer = useAppState((s) => s.signedOutByServer);
  const version = useAppState((s) => s.version);
  const allowed = permission === "granted";
  // A computer that has connected before starts at the address, which is already filled in;
  // at the microphone first, while that is not allowed.
  const [slide, setSlide] = useState<Slide>(
    lastServer === "" ? "about" : allowed ? "server" : "microphone",
  );
  const [address, setAddress] = useState(lastServer);
  const [found, setFound] = useState<ServerFound | null>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  // Refused: the toast says why, the field stays marked until the next try.
  const [isRefused, setRefused] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const setup = found?.needsSetup === true;

  // What was allowed in the system's settings meanwhile is shown as allowed: asking again
  // after a refusal shows no dialog, it only reads the answer.
  useEffect(() => {
    const reread = () => {
      if (permission === "denied") void core.requestMicrophone();
    };
    window.addEventListener("focus", reread);
    return () => {
      window.removeEventListener("focus", reread);
    };
  }, [permission]);

  const canGoOn =
    slide === "server"
      ? canTry(address)
      : slide === "account"
        ? username !== "" && password !== "" && (!setup || displayName !== "")
        : true;

  const back = () => {
    setRefused(false);
    setSlide(SLIDES[Math.max(0, SLIDES.indexOf(slide) - 1)] ?? "about");
  };

  const next = async () => {
    // Return can arrive twice (the field and the card): one sign-in, one device.
    if (isBusy || !canGoOn) return;
    setRefused(false);
    if (slide === "about") setSlide("microphone");
    else if (slide === "microphone") setSlide("server");
    else if (slide === "server") {
      setBusy(true);
      const answer = await core.connect(address);
      setBusy(false);
      setFound(answer);
      if (answer === null) {
        setRefused(true);
        toast.error(t("failed.connect"), t("connect.unreachable"));
      } else setSlide("account");
    } else if (found) {
      setBusy(true);
      const code = await core.signIn(
        found,
        username.toLowerCase(),
        password,
        setup ? displayName : null,
      );
      setBusy(false);
      if (code !== null) {
        setRefused(true);
        toast.error(t(setup ? "failed.setup" : "failed.signIn"), t(signInProblem(code, setup)));
      }
    }
  };
  const submit = () => void next();
  const pane = microphoneSettings(platform);

  return (
    <div
      className="relative flex h-full flex-col items-center"
      onKeyDown={(e) => {
        // Return on a slide with no field goes on, as the default key does.
        if (e.key === "Enter" && !(e.target instanceof HTMLInputElement)) submit();
      }}
    >
      <DiaryBackdrop />
      <div {...dragRegion} className="absolute inset-x-0 top-0 h-10" />
      <div className="flex-1" />
      <Card>
        {slide === "about" && (
          <div className="flex flex-col items-center gap-3 py-3 text-center">
            <img src={mark} alt="" className="size-24" draggable={false} />
            <h1 className="text-display font-bold text-ink">{t("app.name")}</h1>
            <p className="text-body text-muted">{t("intro.body")}</p>
          </div>
        )}
        {slide === "microphone" && (
          <>
            <h1 className="text-title font-bold text-ink">{t("permissions.title")}</h1>
            <div className="flex items-center gap-3 rounded-block border border-border bg-surface p-3">
              <Mic className="size-[18px] text-ink" />
              <div className="flex flex-1 flex-col gap-0.5">
                <span className="text-body font-semibold text-ink">
                  {t("permissions.microphone")}
                </span>
                <span className="text-caption text-muted">{t("permissions.microphoneWhy")}</span>
              </div>
              {allowed ? (
                <Chip label={t("permissions.allowed")} tone="ok" />
              ) : (
                <Key
                  kind="accent"
                  height={32}
                  onClick={() => {
                    if (permission === "notAsked") void core.requestMicrophone();
                    else if (pane !== null) open(pane);
                  }}
                >
                  {t(permission === "notAsked" ? "permissions.allow" : "permissions.settings")}
                </Key>
              )}
            </div>
          </>
        )}
        {slide === "server" && (
          <>
            <h1 className="text-title font-bold text-ink">{t("connect.title")}</h1>
            {/* Said after the server signed this computer out, so it is not a mystery. */}
            {signedOutByServer && (
              <p className="text-caption text-accent">{t("connect.signedOutMac")}</p>
            )}
            <Field
              label={t("connect.address")}
              value={address}
              onChange={setAddress}
              isMono
              note={
                address.toLowerCase().startsWith("http://") ? t("connect.notEncrypted") : undefined
              }
              isError={isRefused}
              submit={submit}
              autoFocus
            />
          </>
        )}
        {slide === "account" && (
          <>
            <h1 className="text-title font-bold text-ink">
              {t(setup ? "setup.title" : "signIn.title")}
            </h1>
            <Field label={t("signIn.username")} value={username} onChange={setUsername} autoFocus />
            {setup && (
              <Field label={t("setup.displayName")} value={displayName} onChange={setDisplayName} />
            )}
            <Field
              label={t(setup ? "setup.password" : "signIn.password")}
              value={password}
              onChange={setPassword}
              isSecret
              isError={isRefused}
              submit={submit}
            />
          </>
        )}
        <div className="flex gap-2">
          {slide !== "about" && (
            <Key kind="flat" onClick={back}>
              {t("common.back")}
            </Key>
          )}
          <Key kind="accent" fills disabled={!canGoOn || isBusy} onClick={submit}>
            {slide === "account" ? t(setup ? "setup.submit" : "signIn.submit") : t("intro.next")}
          </Key>
        </div>
        {/* Where in the steps this is. */}
        <div className="flex justify-center gap-1.5">
          {SLIDES.map((step) => (
            <span
              key={step}
              className={clsx(
                "h-1.5 rounded-full transition-all duration-200 ease-out",
                step === slide ? "w-5 bg-accent" : "w-1.5 bg-border",
              )}
            />
          ))}
        </div>
      </Card>
      <div className="flex-1" />
      {/* Over the dimmed backdrop, in either appearance. */}
      <p className="relative pb-3 font-mono text-[10px] text-white/70">
        {t("intro.footer", { version })}
      </p>
    </div>
  );
}

/** A temporary password must be replaced before the diary opens. */
export function Password() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  // Not taken: the toast says why, the field stays marked until it is typed in again.
  const [isRefused, setRefused] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const canSave = current !== "" && next.length >= 10 && !isSaving;
  const save = () => {
    if (!canSave) return;
    setSaving(true);
    void core.changePassword(current, next).then((code) => {
      setSaving(false);
      setRefused(code !== null);
      if (code !== null) toast.error(t("failed.password"), t(passwordProblem(code, true)));
    });
  };
  return (
    <div className="flex h-full items-center justify-center bg-surface">
      <div {...dragRegion} className="absolute inset-x-0 top-0 h-10" />
      <Card lifted={false}>
        <h1 className="text-title font-bold text-ink">{t("password.title")}</h1>
        <p className="text-body text-muted">{t("password.intro")}</p>
        <Field
          label={t("password.current")}
          value={current}
          onChange={(value) => {
            setCurrent(value);
            setRefused(false);
          }}
          isSecret
          autoFocus
        />
        <Field
          label={t("password.next")}
          value={next}
          onChange={(value) => {
            setNext(value);
            setRefused(false);
          }}
          isSecret
          isError={isRefused}
          submit={save}
        />
        <div className="flex gap-2">
          <Key kind="flat" onClick={() => void core.signOut()}>
            {t("common.signOut")}
          </Key>
          <Key kind="accent" fills disabled={!canSave} onClick={save}>
            {t("password.submit")}
          </Key>
        </div>
      </Card>
    </div>
  );
}
