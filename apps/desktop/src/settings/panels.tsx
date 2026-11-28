// The panels of Settings that are the account's.
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Theme } from "../generated/Theme";
import { useAppState } from "../lib/app-state";
import { chromeActions } from "../lib/chrome";
import { formatRate } from "../lib/format";
import { core } from "../lib/ipc";
import { changeSettings, useSettings } from "../lib/settings";
import { open } from "../lib/system";
import { toast } from "../lib/toast";
import { passwordProblem } from "../sign-in/password-problem";
import { Field, Key, Line, Panel, Segments, Toggle } from "../ui/kit";
import { NameDialog } from "../ui/name-dialog";

const NOTE = "text-caption text-muted";

export function AccountPanel() {
  const { t } = useTranslation();
  const account = useAppState((s) => s.account);
  if (account === null) return null;
  return (
    <Panel title={t("menu.account")}>
      <Line label={t("menu.name")}>
        <span className="truncate text-body font-semibold text-ink">{account.displayName}</span>
        <Key
          kind="flat"
          height={28}
          onClick={() => {
            chromeActions.show(
              t("admin.rename"),
              <NameDialog
                label={t("setup.displayName")}
                initial={account.displayName}
                save={(name) => void core.rename(name)}
              />,
            );
          }}
        >
          {t("entry.change")}
        </Key>
      </Line>
      <Line label={t("signIn.username")} value={account.username} />
      <Line label={t("menu.server")} value={account.serverUrl} isLast />
    </Panel>
  );
}

/** The password, changed where the account is: two fields and a key, not a page. */
export function PasswordPanel() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  // Not taken: the toast says why, the field stays marked until it is typed in again.
  const [isRefused, setRefused] = useState(false);
  const [isSaved, setSaved] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const canSave = current !== "" && next.length >= 10 && !isSaving;
  const save = () => {
    if (!canSave) return;
    setSaving(true);
    setSaved(false);
    void core.changePassword(current, next).then((code) => {
      setSaving(false);
      setRefused(code !== null);
      if (code !== null) toast.error(t("failed.password"), t(passwordProblem(code, false)));
      if (code === null) {
        setCurrent("");
        setNext("");
        setSaved(true);
      }
    });
  };
  return (
    <Panel title={t("password.section")}>
      <div className="flex flex-col gap-1 p-3">
        <Field
          label={t("password.currentOwn")}
          value={current}
          onChange={(value) => {
            setCurrent(value);
            setRefused(false);
          }}
          isSecret
        />
        <Field
          label={t("password.next")}
          value={next}
          onChange={(value) => {
            setNext(value);
            setRefused(false);
          }}
          isSecret
          note={isSaved ? t("password.saved") : t("password.otherDevices")}
          isError={isRefused}
          submit={save}
        />
        <div className="flex">
          <Key kind="hard" disabled={!canSave} onClick={save}>
            {t("password.submit")}
          </Key>
        </div>
      </div>
    </Panel>
  );
}

/**
 * A key that asks again before it acts: the first click arms it (in red, saying so), the
 * second acts. Moving away is "no": it does not stay armed. As wide as its panel, so asking
 * again moves nothing.
 */
export function ConfirmKey({
  label,
  confirm,
  height,
  run,
}: {
  label: string;
  confirm: string;
  height?: number;
  run: () => void;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <Key
      kind={armed ? "record" : "hard"}
      height={height}
      fills
      className="w-full"
      onMouseLeave={() => {
        setArmed(false);
      }}
      onClick={() => {
        if (armed) {
          setArmed(false);
          run();
        } else {
          setArmed(true);
        }
      }}
    >
      <span key={armed ? "confirm" : "label"} className="animate-[fade_180ms_ease-out]">
        {armed ? confirm : label}
      </span>
    </Key>
  );
}

export function SessionPanel() {
  const { t } = useTranslation();
  return (
    <Panel title={t("menu.sessionMac")}>
      <div className="flex flex-col gap-2 p-3">
        <ConfirmKey
          label={t("common.signOut")}
          confirm={t("menu.signOutConfirm")}
          run={() => void core.signOut()}
        />
        <p className={NOTE}>{t("menu.signOutNote")}</p>
      </div>
    </Panel>
  );
}

const GAPS = [500, 1000, 1500, 2000];

export function PlaybackPanel() {
  const { t } = useTranslation();
  const settings = useSettings();
  // A pause set elsewhere to something in between lights the nearest key.
  const nearest = GAPS.reduce((best, gap) =>
    Math.abs(gap - settings.playbackGapMs) < Math.abs(best - settings.playbackGapMs) ? gap : best,
  );
  return (
    <Panel title={t("menu.playback")}>
      <Toggle
        label={t("menu.transitionSounds")}
        isOn={settings.transitionSounds}
        change={(on) => void changeSettings({ transitionSounds: on })}
      />
      <Toggle
        label={t("menu.loudnessMatching")}
        isOn={settings.loudnessMatching}
        change={(on) => void changeSettings({ loudnessMatching: on })}
      />
      <p className="px-3 pt-2.5 text-body text-ink">{t("menu.gap")}</p>
      <Segments
        options={GAPS.map((gap) => ({
          value: gap,
          label: t("menu.gapValue", { seconds: formatRate(gap / 1000) }),
        }))}
        selection={nearest}
        choose={(gap) => void changeSettings({ playbackGapMs: gap })}
      />
    </Panel>
  );
}

const THEMES: Theme[] = ["system", "light", "dark"];

export function AppearancePanel() {
  const { t } = useTranslation();
  const theme = useSettings().theme;
  return (
    <Panel title={t("menu.appearance")}>
      <Segments
        options={THEMES.map((value) => ({ value, label: t(`menu.theme.${value}`) }))}
        selection={theme}
        choose={(value) => void changeSettings({ theme: value })}
      />
    </Panel>
  );
}

export function AboutPanel() {
  const { t } = useTranslation();
  const version = useAppState((s) => s.version);
  const repo = useAppState((s) => s.repoUrl);
  return (
    <Panel title={t("menu.about")}>
      <Line label={t("app.name")} value={t("menu.version", { version })} />
      <p className="border-b border-border p-3 text-caption text-muted">{t("menu.privacy")}</p>
      {/* The project's home: the code, the issues, every release. */}
      <Line label={t("menu.source")}>
        <Key
          height={28}
          onClick={() => {
            open(repo);
          }}
        >
          {t("menu.openGitHub")}
        </Key>
      </Line>
      <Line label={t("menu.madeBy")} isLast />
    </Panel>
  );
}
