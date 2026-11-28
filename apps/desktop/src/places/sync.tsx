// Sync: whether the server can be reached and what the app is doing about it at the left; what is
// still waiting to go to it, entry by entry, and the last syncs at the right.
import { formatDuration, localParts } from "@repo/core";
import { useTranslation } from "react-i18next";

import type { AudioFile } from "../generated/AudioFile";
import type { Entry } from "../generated/Entry";
import type { Problem } from "../generated/Problem";
import { useAppState, useDiary } from "../lib/app-state";
import { formatDay } from "../lib/dates";
import { formatClock } from "../lib/format";
import { core } from "../lib/ipc";
import { VersionNotice } from "../settings/version";
import { Chip, Columns, Key, Line, Panel, PlaceBar } from "../ui/kit";
import { SyncChip, SyncStateChip } from "../ui/sync";

/** What a problem means, in a sentence. */
export function problemKey(problem: Pick<Problem, "code" | "status">): string {
  switch (problem.code) {
    case "offline":
      return "sync.problem.offlineMac";
    case "unreachable":
    case "network":
      return "sync.problem.unreachable";
    case "not-from-the-server":
      return "sync.problem.notServerMac";
    case "storage.full":
      return "sync.problem.fullMac";
    default:
      return problem.status >= 500 ? "sync.problem.server" : "sync.problem.refusedMac";
  }
}

const NOTE = "px-1 text-caption text-muted";

/** Why an entry waits: the server refused its recording, has not got the entry, or its audio. */
export function waitReason(
  entry: Pick<Entry, "version">,
  audio: Pick<AudioFile, "state"> | undefined,
): "refused" | "entry" | "audio" {
  if (audio?.state === "conflict") return "refused";
  return entry.version === 0 ? "entry" : "audio";
}

/** Every entry with something the server does not have yet, newest first. */
function Waiting() {
  const { t } = useTranslation();
  const { entries, audio, outbox, serverAudio } = useDiary();
  const unsent = new Map(
    audio.filter((a) => a.state === "pending" || a.state === "conflict").map((a) => [a.entryId, a]),
  );
  const rows = entries
    .filter((e) => e.version === 0 || unsent.has(e.id))
    .sort((a, b) => (a.pinnedAt < b.pinnedAt ? 1 : -1));
  // Refused by the server: changes it would not take, recordings it marked as a conflict.
  const parked =
    outbox.filter((o) => o.parked === true).length +
    audio.filter((a) => a.state === "conflict").length;
  const length = (id: string) =>
    audio.find((a) => a.entryId === id)?.durationMs ?? serverAudio[id]?.durationMs;
  return (
    <Panel title={t("sync.waitingCount", { count: rows.length })}>
      <Line label={t("sync.attention")} value={String(parked)} />
      {parked > 0 && (
        <div className="p-3">
          <Key
            kind="hard"
            height={30}
            fills
            className="w-full"
            onClick={() => void core.resendRefused()}
          >
            {t("sync.resend")}
          </Key>
        </div>
      )}
      {rows.length === 0 && (
        <p className="p-3 text-caption text-muted">{t("sync.nothingWaiting")}</p>
      )}
      {rows.map((entry, index) => {
        const parts = localParts(entry.pinnedAt, entry.pinnedTz);
        const reason = waitReason(entry, unsent.get(entry.id));
        const ms = length(entry.id);
        return (
          <div
            key={entry.id}
            className={`flex flex-col gap-0.5 px-3 py-2 ${index === rows.length - 1 ? "" : "border-b border-border"}`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`flex-1 truncate text-body font-medium ${entry.title === null ? "text-muted" : "text-ink"}`}
              >
                {entry.title ?? t("day.untitled")}
              </span>
              <Chip
                label={t(`sync.wait.${reason}`)}
                tone={reason === "refused" ? "error" : "warn"}
              />
            </div>
            <span className="truncate font-mono text-caption text-muted">
              {[
                formatDay(parts.date),
                parts.time,
                ms === undefined ? "–" : formatDuration(ms),
                entry.id.slice(-8),
              ].join(" · ")}
            </span>
          </div>
        );
      })}
    </Panel>
  );
}

export function SyncPlace() {
  const { t } = useTranslation();
  const state = useAppState((s) => s);
  const { problem, server, reach, history } = state;
  const shown = history.slice(0, 12);
  return (
    <div className="flex h-full flex-col">
      <PlaceBar title={t("sync.title")}>
        <SyncChip />
        <Key kind="accent" height={32} disabled={state.syncing} onClick={() => void core.syncNow()}>
          {t("sync.syncNow")}
        </Key>
      </PlaceBar>
      <div className="flex-1 overflow-y-auto p-5">
        <Columns
          left={
            <>
              <Panel title={t("sync.server")}>
                <Line label={t("sync.state")}>
                  <SyncStateChip />
                </Line>
                <Line label={t("sync.address")} value={state.account?.serverUrl ?? "–"} />
                <Line label={t("sync.serverVersion")} value={server?.version ?? "–"} />
                <Line label={t("sync.appVersion")} value={state.version} />
                <VersionNotice />
                {/* Why the last sync did not get through, in words and with the code, so a
                    problem can be told to whoever runs the server. */}
                <Line
                  label={t("sync.problem.label")}
                  value={
                    problem
                      ? `${formatClock(problem.atMs)} · ${problem.status === 0 ? "" : `${String(problem.status)} `}${problem.code}`
                      : "–"
                  }
                />
                <Line
                  label={t("sync.lastAnswer")}
                  value={
                    server
                      ? t("sync.answered", { time: formatClock(server.atMs), ms: server.pingMs })
                      : "–"
                  }
                />
                {/* Always there, so that the server going away moves nothing. */}
                <Line
                  label={t("sync.nextTry")}
                  value={
                    reach === "ok" || state.retryAtMs === null ? "–" : formatClock(state.retryAtMs)
                  }
                  isLast
                />
              </Panel>
              <Panel title={t("sync.history")}>
                {shown.length === 0 && (
                  <p className="p-3 text-caption text-muted">{t("sync.none")}</p>
                )}
                {shown.map((run, index) => (
                  <Line
                    key={run.id}
                    label={formatClock(run.atMs)}
                    isLast={index === shown.length - 1}
                  >
                    <Chip
                      label={
                        run.ok
                          ? t("sync.ok")
                          : run.reach === "ok"
                            ? t("sync.failed")
                            : t(`sync.reach.${run.reach}`)
                      }
                      tone={run.ok ? "ok" : run.reach === "ok" ? "error" : "warn"}
                    />
                    <span className="w-[50px] shrink-0 text-right font-mono text-caption text-muted">
                      {t("sync.took", { seconds: run.seconds.toFixed(1) })}
                    </span>
                  </Line>
                ))}
              </Panel>
            </>
          }
          right={
            <>
              <Waiting />
              {/* Under the last panel of its column, so that saying them pushes nothing down:
                  what went wrong, that a full server keeps recordings waiting here, and why
                  nothing is being sent and that nothing is lost by it. */}
              {problem && <p className={NOTE}>{t(problemKey(problem))}</p>}
              {state.serverStorage === "full" && (
                <p className="px-1 text-caption text-accent">{t("sync.serverFullNoteMac")}</p>
              )}
              {reach !== "ok" && <p className={NOTE}>{t(`sync.reachNote.${reach}`)}</p>}
            </>
          }
        />
      </div>
    </div>
  );
}
