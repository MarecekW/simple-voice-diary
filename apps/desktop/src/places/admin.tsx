// The server and its users: the server's figures across the top, the users as a table under them.
// An admin sees counts and storage, never anyone's diary.
import { cleanLine, formatSize } from "@repo/core";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Pencil, ShieldAlert, ShieldOff, UserMinus, UserPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { queryClient, useAppState } from "../lib/app-state";
import { type MenuAction, type RowMenu, chromeActions } from "../lib/chrome";
import { type Schemas, listed, result, serverApi } from "../lib/server";
import { toast } from "../lib/toast";
import { DotsKey, rowMenuHandlers } from "../ui/chrome";
import { Chip, Field, Key, Panel, PlaceBar } from "../ui/kit";
import { NameDialog } from "../ui/name-dialog";
import { Figure, Heading, TableLine, TablePlate } from "../ui/table";

type User = Schemas["UserSummaryDto"];
type Status = Schemas["AdminStatusDto"];

const STATUS = ["admin", "status"];
const USERS = ["admin", "users"];

/** A temporary password is shown once, to be passed on to the user. */
function Issued({ password }: { password: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex min-h-11 select-text items-center rounded-block bg-sunken px-3 font-mono text-title font-medium text-ink">
        {password}
      </div>
      <Key
        kind="accent"
        fills
        onClick={() => {
          chromeActions.closeDialog();
        }}
      >
        {t("admin.noted")}
      </Key>
    </div>
  );
}

function issued(
  t: (key: string, values?: Record<string, unknown>) => string,
  username: string,
  password: string,
) {
  chromeActions.show(
    t("admin.temporaryPassword"),
    <Issued password={password} />,
    t("admin.temporaryNote", { username }),
  );
}

/** The two things a new user needs: a name to sign in with and a name to be called by. */
function NewUserDialog({
  create,
}: {
  create: (username: string, displayName: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  // Not made: the toast says why, the name stays marked until it is typed in again.
  const [isRefused, setRefused] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const canCreate = username !== "" && displayName !== "" && !isBusy;
  const done = () => {
    if (!canCreate) return;
    setBusy(true);
    void create(username.trim().toLowerCase(), cleanLine(displayName).trim()).then((made) => {
      setRefused(!made);
      setBusy(false);
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <Field
        label={t("signIn.username")}
        value={username}
        onChange={(value) => {
          setUsername(value);
          setRefused(false);
        }}
        isError={isRefused}
        submit={done}
        autoFocus
      />
      <Field
        label={t("setup.displayName")}
        value={displayName}
        onChange={setDisplayName}
        submit={done}
      />
      <div className="flex justify-end gap-2">
        <Key
          kind="flat"
          onClick={() => {
            chromeActions.closeDialog();
          }}
        >
          {t("common.cancel")}
        </Key>
        <Key kind="accent" disabled={!canCreate} onClick={done}>
          {t("admin.create")}
        </Key>
      </div>
    </div>
  );
}

export function AdminPlace() {
  const { t } = useTranslation();
  const me = useAppState((s) => s.account?.username ?? "");
  // Asked again each time the place opens: the figures are the server's, and change.
  const server = useQuery({
    queryKey: STATUS,
    queryFn: () => listed(serverApi.GET("/api/v1/admin/status")),
    staleTime: 0,
  });
  const list = useQuery({
    queryKey: USERS,
    queryFn: () => listed(serverApi.GET("/api/v1/users")),
    staleTime: 0,
  });
  const status = server.data ?? null;
  const users = list.data?.users ?? [];
  const isLoading = server.isFetching || list.isFetching;
  const load = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: STATUS }),
      queryClient.invalidateQueries({ queryKey: USERS }),
    ]);
  };

  const update = async (id: string, body: Schemas["UpdateUserDto"]) => {
    const answer = await result(
      serverApi.PATCH("/api/v1/users/{id}", { params: { path: { id } }, body }),
    );
    await load();
    if (answer.ok) {
      const password = answer.value.temporaryPassword;
      if (password !== undefined) issued(t, answer.value.user.username, password);
    } else {
      // The last admin cannot be disabled or made a member, for one.
      toast.error(
        t(
          body.displayName !== undefined
            ? "failed.name"
            : body.resetPassword === true
              ? "failed.userReset"
              : body.role !== undefined
                ? "failed.userRole"
                : body.disabled === true
                  ? "failed.userDisable"
                  : "failed.userEnable",
        ),
        t(answer.code === "users.last_admin" ? "admin.lastAdmin" : "errors.notDone"),
      );
    }
  };

  /** Makes the user; says why not in a toast. Whether it was made. */
  const create = async (username: string, displayName: string): Promise<boolean> => {
    const answer = await result(
      serverApi.POST("/api/v1/users", { body: { username, displayName } }),
    );
    if (answer.ok) {
      await load();
      const password = answer.value.temporaryPassword;
      if (password !== undefined) issued(t, answer.value.user.username, password);
      else chromeActions.closeDialog();
      return true;
    }
    toast.error(
      t("failed.userCreate"),
      t(
        answer.code === "request.invalid"
          ? "admin.badUsername"
          : answer.code === "users.username_taken"
            ? "admin.taken"
            : "errors.generic",
      ),
    );
    return false;
  };

  const menu = (user: User): RowMenu => {
    const actions: MenuAction[] = [
      {
        id: "rename",
        label: t("admin.rename"),
        icon: <Pencil />,
        tone: "info",
        run: () => {
          chromeActions.show(
            t("admin.rename"),
            <NameDialog
              label={t("setup.displayName")}
              initial={user.displayName}
              save={(name) => void update(user.id, { displayName: name })}
            />,
            user.username,
          );
        },
      },
    ];
    // Nobody resets, disables or demotes themselves from here.
    if (user.username !== me) {
      actions.push(
        {
          id: "reset",
          label: t("admin.resetPassword"),
          icon: <KeyRound />,
          tone: "warn",
          run: () => void update(user.id, { resetPassword: true }),
        },
        user.disabled
          ? {
              id: "enable",
              label: t("admin.enable"),
              icon: <UserPlus />,
              tone: "ok",
              run: () => void update(user.id, { disabled: false }),
            }
          : {
              id: "disable",
              label: t("admin.disable"),
              icon: <UserMinus />,
              tone: "danger",
              run: () => void update(user.id, { disabled: true }),
            },
        user.role === "admin"
          ? {
              id: "member",
              label: t("admin.makeMember"),
              icon: <ShieldOff />,
              run: () => void update(user.id, { role: "member" }),
            }
          : {
              id: "admin",
              label: t("admin.makeAdmin"),
              icon: <ShieldAlert />,
              tone: "danger",
              run: () => void update(user.id, { role: "admin" }),
            },
      );
    }
    return { id: user.id, title: user.displayName, subtitle: user.username, actions };
  };

  const figure = (value: (s: Status) => string) => (status ? value(status) : "–");
  const cells: [string, string][] = [
    [t("admin.version"), figure((s) => s.version)],
    [t("admin.users"), figure((s) => String(s.userCount))],
    [t("admin.diskFree"), figure((s) => formatSize(s.disk.freeBytes))],
    [t("admin.database"), figure((s) => formatSize(s.disk.databaseBytes))],
    [t("admin.jobsQueuedShort"), figure((s) => String(s.jobs.queued))],
    [t("admin.jobsRunningShort"), figure((s) => String(s.jobs.running))],
    [t("admin.jobsFailedShort"), figure((s) => String(s.jobs.failed))],
  ];

  return (
    <div className="flex h-full flex-col">
      <PlaceBar title={t("admin.title")}>
        <Key kind="flat" height={32} disabled={isLoading} onClick={() => void load()}>
          {t("common.refresh")}
        </Key>
        <Key
          kind="accent"
          height={32}
          onClick={() => {
            chromeActions.show(t("admin.newUser"), <NewUserDialog create={create} />);
          }}
        >
          {t("admin.newUser")}
        </Key>
      </PlaceBar>
      <div className="flex-1 overflow-y-auto p-5">
        <div className="flex max-w-[860px] flex-col gap-4">
          {/* The server at a glance: one plate of figures, each under its name. */}
          <Panel title={t("admin.server")}>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
              {cells.map(([name, value]) => (
                <div key={name} className="flex h-14 flex-col justify-center gap-1 px-3">
                  <span className="truncate font-mono text-[10px] font-medium uppercase tracking-[0.3px] text-muted">
                    {name}
                  </span>
                  <span className="truncate font-mono text-[13px] font-medium text-ink">
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
          <section className="flex flex-col gap-1.5">
            <h3 className="px-1 text-caption font-semibold uppercase tracking-[0.4px] text-muted">
              {t("admin.users")}
            </h3>
            <TablePlate>
              <TableLine isHeading>
                <Heading text={t("menu.name")} />
                <Heading text={t("signIn.username")} width={130} />
                <Heading text={t("sync.entries")} width={60} align="right" />
                <Heading text={t("admin.storage")} width={80} align="right" />
                <Heading text={t("menu.devices")} width={64} align="right" />
                <span className="w-8 shrink-0" />
              </TableLine>
              {users.map((user, index) => (
                <TableLine
                  key={user.id}
                  isLast={index === users.length - 1}
                  {...rowMenuHandlers(user.id, () => menu(user))}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate text-body font-medium text-ink">
                      {user.displayName}
                    </span>
                    {user.role === "admin" && <Chip label={t("admin.admin")} tone="warn" />}
                    {user.disabled && <Chip label={t("admin.disabled")} tone="error" />}
                    {user.username === me && <Chip label={t("admin.you")} tone="ok" />}
                  </span>
                  <Figure text={user.username} width={130} />
                  <Figure text={String(user.entryCount)} width={60} align="right" />
                  <Figure text={formatSize(user.storageBytes)} width={80} align="right" />
                  <Figure text={String(user.deviceCount)} width={64} align="right" />
                  <DotsKey label={t("admin.actions")} menu={() => menu(user)} />
                </TableLine>
              ))}
            </TablePlate>
          </section>
        </div>
      </div>
    </div>
  );
}
