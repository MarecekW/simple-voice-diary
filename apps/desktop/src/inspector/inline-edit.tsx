// Text that a double click turns into a field, in place: the name in the display, the note in its
// window. Save, Return (in the name), Escape and a click elsewhere all save it. The field is set in
// the same type and spacing as the text it stands for, so the words do not move when it opens. The
// entry is fixed when editing begins, so an entry that ends meanwhile is not mixed up with the next
// one.
import { clsx } from "clsx";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Account } from "../generated/Account";
import type { DiaryData } from "../generated/DiaryData";
import { appState, queryClient } from "../lib/app-state";
import { core } from "../lib/ipc";
import { Key } from "../ui/kit";
import { savedNote, savedTitle } from "./text";

export type InlineField = "title" | "note";

/** Ends, and saves, what is being typed in place. Set while a field is open. */
let endInlineEdit: (() => void) | null = null;

/**
 * Escape, while something is being typed in place: it is saved, as a click elsewhere saves
 * it. Nothing typed is lost to a key. Says whether there was anything to end.
 */
export function endTyping(): boolean {
  const end = endInlineEdit;
  endInlineEdit = null;
  end?.();
  return end !== null;
}

/** The account's limits for a name and a note, as the server last said them. */
export function limits(account: Account) {
  return { title: account.titleMaxLength, note: account.noteMaxLength };
}

/**
 * Saves an entry's name or note as typed in place. What was typed shows at once, before it
 * has gone through the diary and been read back: otherwise the old words would stand there
 * for a moment after Save. A save the diary did not take puts the records back as they are
 * (the core has said why in a toast); says whether it was taken.
 */
async function saveInline(field: InlineField, entryId: string, typed: string): Promise<boolean> {
  const data = queryClient.getQueryData<DiaryData | null>(["diary"]);
  const entry = data?.entries.find((e) => e.id === entryId);
  const account = appState.get()?.account;
  if (!data || !entry || entry.deletedAt !== null || !account) return true;
  const most = limits(account);
  const value = field === "title" ? savedTitle(typed, most.title) : savedNote(typed, most.note);
  if (value === entry[field]) return true;
  queryClient.setQueryData<DiaryData>(["diary"], {
    ...data,
    entries: data.entries.map((e) => (e.id === entryId ? { ...e, [field]: value } : e)),
  });
  const saved = await core.editEntry(entryId, {
    fields: { [field]: value },
    tagsAdd: [],
    tagsRemove: [],
  });
  if (!saved) await queryClient.invalidateQueries({ queryKey: ["diary"] });
  return saved;
}

export function InlineEdit({
  entryId,
  field,
  initial,
  className,
  children,
}: {
  entryId: string;
  field: InlineField;
  initial: string;
  /** The type of the words it stands for. */
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const typed = useRef("");
  const open = useRef(false);
  const mounted = useRef(true);

  const reopen = (words: string) => {
    typed.current = words;
    setText(words);
    open.current = true;
    setEditing(true);
    endInlineEdit = done;
  };

  const done = () => {
    if (!open.current) return;
    open.current = false;
    if (endInlineEdit === done) endInlineEdit = null;
    setEditing(false);
    const words = typed.current;
    void saveInline(field, entryId, words).then((saved) => {
      // Not taken: the field opens again with what was typed, to save once more.
      if (!saved && mounted.current) reopen(words);
    });
  };

  // An entry that leaves while it is being edited keeps what was typed. Only when it goes:
  // a cleanup on every render would close the field as soon as it opens.
  const latestDone = useRef(done);
  useEffect(() => {
    latestDone.current = done;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latestDone.current();
    };
  }, []);

  const begin = () => {
    reopen(initial);
  };

  const change = (value: string) => {
    typed.current = value;
    setText(value);
  };

  const saveKey = (
    // Small enough to sit on the name's line without making it taller.
    <Key
      kind="accent"
      height={22}
      inset={8}
      fontSize={12}
      // The field keeps the focus until the click: a mouse-down on the key would blur it first.
      onMouseDown={(e) => e.preventDefault()}
      onClick={done}
    >
      {t("admin.save")}
    </Key>
  );

  if (!editing) {
    return (
      <div className="cursor-text" onDoubleClick={begin}>
        {children}
      </div>
    );
  }
  if (field === "title") {
    return (
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={text}
          placeholder={t("day.untitled")}
          spellCheck={false}
          onChange={(e) => change(e.target.value)}
          onBlur={done}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.stopPropagation();
              done();
            }
          }}
          className={clsx(
            "min-w-0 flex-1 select-text bg-transparent text-ink outline-none",
            className,
          )}
        />
        {saveKey}
      </div>
    );
  }
  return (
    <div className="relative h-full">
      <textarea
        autoFocus
        value={text}
        onChange={(e) => change(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            done();
          }
        }}
        className={clsx(
          "h-full w-full resize-none select-text bg-transparent text-ink outline-none",
          className,
        )}
      />
      <div className="absolute bottom-0 right-0">{saveKey}</div>
    </div>
  );
}
