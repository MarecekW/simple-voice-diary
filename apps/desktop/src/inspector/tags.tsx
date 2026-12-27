// The tags of one entry, a row each: its colour, its name and the cross that takes it off. A click
// opens the tag's colours right under it. Then the way to add one: typed, or a known one clicked.
import {
  cleanLine,
  isStrongTagColor,
  normalizeTagName,
  PALE_TAG_COLORS,
  STRONG_TAG_COLORS,
  tagDisplayName,
  tagsLike,
} from "@repo/core";
import { clsx } from "clsx";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Account } from "../generated/Account";
import type { Entry } from "../generated/Entry";
import type { Tag } from "../generated/Tag";
import { core } from "../lib/ipc";
import { tagBackground } from "../lib/tag-colors";
import { Fold, FOLD_MS } from "../ui/fold";
import { Key, Panel } from "../ui/kit";
import { TagDot } from "../ui/tag-dot";
import { edit } from "./edit";
import { fitting } from "./text";

export function Tags({
  entry,
  entries,
  tags,
  account,
}: {
  entry: Entry;
  entries: readonly Entry[];
  tags: Tag[];
  account: Account;
}) {
  const { t } = useTranslation();
  const [newTag, setNewTag] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [first] = useState(entry.tags);
  /** A colour just picked, shown until the server's answer has come back with the diary. */
  const [chosen, setChosen] = useState<{ name: string; color: string | null } | null>(null);
  const stored = (name: string): Tag =>
    tags.find((tag) => tag.name === name) ?? { name, displayName: name, color: null };
  if (chosen !== null && stored(chosen.name).color === chosen.color) setChosen(null);
  const tagOf = (name: string): Tag =>
    chosen?.name === name ? { ...stored(name), color: chosen.color } : stored(name);
  const others = tags.filter((tag) => !entry.tags.includes(tag.name));
  const isFull = entry.tags.length >= account.tagsPerEntry;
  const isDeleted = entry.deletedAt !== null;

  const add = (raw: string) => {
    const display = fitting(tagDisplayName(cleanLine(raw)), account.tagMaxLength);
    // The server takes so many tags on an entry and no more.
    if (display === "" || entry.tags.includes(normalizeTagName(display)) || isFull) return;
    setNewTag("");
    void edit(entry.id, { tagsAdd: [display] }).then((saved) => {
      // Not taken: the tag stands in the field again, unless something else was typed.
      if (!saved) setNewTag((now) => (now === "" ? raw : now));
    });
  };
  const remove = (name: string) => {
    setLeaving(name);
    setTimeout(() => {
      void edit(entry.id, { tagsRemove: [name] }).finally(() => setLeaving(null));
      setOpened((now) => (now === name ? null : now));
    }, FOLD_MS);
  };
  const paint = (name: string, color: string | null) => {
    setChosen({ name, color });
    void core.setTagColor(name, color).then((saved) => {
      if (!saved) setChosen(null);
    });
  };

  return (
    <Panel title={t("entry.tags")}>
      <div className={clsx("flex flex-col", isDeleted && "pointer-events-none")} inert={isDeleted}>
        {entry.tags.length === 0 && (
          <p className="px-3 pt-3 text-caption text-muted">{t("entry.noTags")}</p>
        )}
        {entry.tags.map((name) => (
          <Fold key={name} open={leaving !== name} appears={!first.includes(name)}>
            <TagRow
              tag={tagOf(name)}
              uses={entries.filter((e) => e.deletedAt === null && e.tags.includes(name)).length}
              isOpen={opened === name}
              onOpen={() => setOpened(opened === name ? null : name)}
              onRemove={() => remove(name)}
              onPaint={(color) => paint(name, color)}
            />
          </Fold>
        ))}
        <div className="flex flex-col gap-2.5 p-3">
          <div className="flex gap-2">
            <input
              value={newTag}
              placeholder={t("entry.addTag")}
              aria-label={t("entry.addTag")}
              disabled={isFull}
              spellCheck={false}
              onChange={(e) => setNewTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) add(newTag);
              }}
              className="h-[34px] min-w-0 flex-1 select-text rounded-control border border-border bg-surface px-2.5 text-body text-ink outline-none transition-colors duration-150 placeholder:text-muted focus:border-accent disabled:opacity-60"
            />
            <Key
              kind="hard"
              height={34}
              disabled={isFull || tagDisplayName(newTag) === ""}
              onClick={() => add(newTag)}
            >
              {t("entry.add")}
            </Key>
          </div>
          {isFull ? (
            <p className="text-caption text-muted">
              {t("entry.tagsFullMac", { count: account.tagsPerEntry })}
            </p>
          ) : (
            others.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagsLike(others, newTag).map((tag) => (
                  <button
                    key={tag.name}
                    type="button"
                    aria-label={t("entry.addThis", { tag: tag.displayName })}
                    onClick={() => add(tag.displayName)}
                    className="flex h-7 items-center gap-1.5 rounded-pill border border-border px-2.5 text-caption font-medium text-ink transition-colors duration-150 hover:bg-sunken"
                  >
                    <TagDot color={tag.color} />
                    {tag.displayName}
                    <Plus className="size-3 text-muted" strokeWidth={2.2} />
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </Panel>
  );
}

function TagRow({
  tag,
  uses,
  isOpen,
  onOpen,
  onRemove,
  onPaint,
}: {
  tag: Tag;
  /** How many entries have it: they all take the colour. */
  uses: number;
  isOpen: boolean;
  onOpen: () => void;
  onRemove: () => void;
  onPaint: (color: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-b border-border">
      <div className="flex">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={t("entry.pickTag", { tag: tag.displayName })}
          onClick={onOpen}
          className="flex h-10 min-w-0 flex-1 items-center gap-2.5 pl-3 pr-2 transition-colors duration-150 hover:bg-sunken"
        >
          <Swatch color={tag.color} />
          <span className="min-w-0 flex-1 truncate text-left font-semibold text-ink">
            {tag.displayName}
          </span>
          <ChevronDown
            className={clsx(
              "size-4 shrink-0 text-muted transition-transform duration-[180ms]",
              isOpen && "rotate-180",
            )}
          />
        </button>
        <button
          type="button"
          aria-label={t("entry.removeTag", { tag: tag.displayName })}
          onClick={onRemove}
          className="flex w-9 shrink-0 items-center justify-center border-l border-border text-muted transition-colors duration-150 hover:bg-sunken hover:text-ink"
        >
          <X className="size-3.5" strokeWidth={2.2} />
        </button>
      </div>
      <Fold open={isOpen}>
        <div className="flex flex-col gap-1.5 px-3 pb-3 pt-1">
          <p className="pb-0.5 text-caption text-muted">{t("entry.coloursAll", { count: uses })}</p>
          <div className="grid grid-cols-5 gap-1.5">
            {[...PALE_TAG_COLORS, ...STRONG_TAG_COLORS].map((color) => (
              <button
                key={color}
                type="button"
                aria-label={t(`entry.colours.${color}`)}
                aria-pressed={tag.color === color}
                onClick={() => onPaint(color)}
                className={clsx(
                  "flex h-7 items-center justify-center rounded-control transition-shadow duration-150",
                  tagBackground(color),
                  isStrongTagColor(color) ? "text-on-tag-strong" : "text-ink",
                  chosenRing(tag.color === color),
                )}
              >
                {tag.color === color && <Check className="size-3.5" strokeWidth={3} />}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={tag.color === null}
            onClick={() => onPaint(null)}
            className={clsx(
              "flex h-7 items-center justify-center gap-1.5 rounded-control text-caption font-medium text-ink transition-shadow duration-150",
              chosenRing(tag.color === null),
            )}
          >
            {tag.color === null && <Check className="size-3.5" strokeWidth={3} />}
            {t("entry.colourNone")}
          </button>
        </div>
      </Fold>
    </div>
  );
}

const chosenRing = (is: boolean): string =>
  is
    ? "shadow-[inset_0_0_0_2px_rgb(var(--color-ink))]"
    : "shadow-[inset_0_0_0_1px_rgb(var(--color-border))] hover:shadow-[inset_0_0_0_1px_rgb(var(--color-wall-edge))]";

function Swatch({ color }: { color: string | null }) {
  return (
    <span
      className={clsx(
        "flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-control border border-wall-edge transition-colors duration-150",
        tagBackground(color),
      )}
    >
      {/* No colour: a line across, so it is not taken for a white one. */}
      {color === null && <span className="h-px w-8 shrink-0 -rotate-45 bg-wall-edge" />}
    </span>
  );
}
