// A dialog with one field: a name to change. Opened with `chromeActions.show(title, <NameDialog …
// />)`.
import { cleanLine } from "@repo/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { fitting } from "../inspector/text";
import { chromeActions } from "../lib/chrome";
import { Field, Key } from "./kit";

/** A name of at most this many characters (as the server counts them). */
const NAME_LIMIT = 80;

export function NameDialog({
  label,
  initial,
  save,
}: {
  label: string;
  initial: string;
  save: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const typed = fitting(cleanLine(name).trim(), NAME_LIMIT);
  const done = () => {
    if (typed === "") return;
    chromeActions.closeDialog();
    save(typed);
  };
  return (
    <div className="flex flex-col gap-2">
      <Field label={label} value={name} onChange={setName} submit={done} autoFocus />
      <div className="flex justify-end gap-2">
        <Key kind="flat" onClick={() => chromeActions.closeDialog()}>
          {t("common.cancel")}
        </Key>
        <Key kind="accent" disabled={typed === ""} onClick={done}>
          {t("admin.save")}
        </Key>
      </div>
    </div>
  );
}
