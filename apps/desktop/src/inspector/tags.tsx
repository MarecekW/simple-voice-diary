// The tags of one entry, a row each: its colour, its name and the cross that takes it off. A click
// opens the tag's colours right under it, its grip drags the row to another place: the first tag
// with a colour gives it to the card. Then the way to add one: typed, or a known one clicked.
import {
  cleanLine,
  inOrder,
  isStrongTagColor,
  normalizeTagName,
  PALE_TAG_COLORS,
  STRONG_TAG_COLORS,
  tagDisplayName,
  tagsLike,
} from "@repo/core";
import { clsx } from "clsx";
import { Check, ChevronDown, GripVertical, Plus, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import type { Account } from "../generated/Account";
import type { Entry } from "../generated/Entry";
import type { Tag } from "../generated/Tag";
import { readDiaryAgain } from "../lib/app-state";
import { tagBackground } from "../lib/tag-colors";
import { tagPaints } from "../lib/tag-paints";
import { Fold, FOLD_MS } from "../ui/fold";
import { Key, Panel } from "../ui/kit";
import { useRowDrag } from "../ui/row-drag";
import { TagDot } from "../ui/tag-dot";
import { edit } from "./edit";
import { fitting } from "./text";

export function Tags({ entry, tags, account }: { entry: Entry; tags: Tag[]; account: Account }) {
  const { t } = useTranslation();
  const [newTag, setNewTag] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  /** Being taken off: their rows slide shut, and stay so until the entry no longer has them. */
  const [leaving, setLeaving] = useState<readonly string[]>([]);
  /** Here since the page opened: these did not slide in. */
  const [first, setFirst] = useState<readonly string[]>(entry.tags);
  const has = (name: string) => entry.tags.includes(name);
  if (!leaving.every(has)) setLeaving(leaving.filter(has));
  if (!first.every(has)) setFirst(first.filter(has));
  const [paints] = useState(() => tagPaints(account));
  const painted = useSyncExternalStore(paints.subscribe, paints.now);
  const tagOf = (name: string): Tag => {
    const tag = tags.find((known) => known.name === name) ?? {
      name,
      displayName: name,
      color: null,
    };
    const color = painted.get(name);
    return color === undefined ? tag : { ...tag, color };
  };
  const others = tags.filter((tag) => !entry.tags.includes(tag.name));
  const isFull = entry.tags.length >= account.tagsPerEntry;
  const isDeleted = entry.deletedAt !== null;

  /** An order just given, shown until the diary has been read with it. */
  const [given, setGiven] = useState<readonly string[] | null>(null);
  const shown = given === null ? entry.tags : inOrder(entry.tags, given);
  const reorder = (order: string[]) => {
    setGiven(order);
    void edit(entry.id, { tagsOrder: order })
      .then(readDiaryAgain)
      .finally(() => setGiven((now) => (now === order ? null : now)));
  };
  const rowDrag = useRowDrag({
    keys: shown,
    onLift: () => setOpened(null),
    onOrder: reorder,
  });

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
    setLeaving((now) => [...now, name]);
    setTimeout(() => {
      setOpened((now) => (now === name ? null : now));
      void edit(entry.id, { tagsRemove: [name] }).then((saved) => {
        if (!saved) setLeaving((now) => now.filter((other) => other !== name));
      });
    }, FOLD_MS);
  };

  return (
    <Panel title={t("entry.tags")}>
      <div className={clsx("flex flex-col", isDeleted && "pointer-events-none")} inert={isDeleted}>
        {entry.tags.length === 0 && (
          <p className="px-3 pt-3 text-caption text-muted">{t("entry.noTags")}</p>
        )}
        <div className="relative">
          {shown.map((name) => (
            <div
              key={name}
              ref={rowDrag.row(name)}
              className={clsx(
                "bg-card",
                rowDrag.lifted === name && "relative z-10 shadow-[0_4px_14px_rgb(0_0_0/0.28)]",
              )}
            >
              <Fold open={!leaving.includes(name)} appears={!first.includes(name)}>
                <TagRow
                  tag={tagOf(name)}
                  isOpen={opened === name}
                  grip={shown.length > 1 ? rowDrag.grip(name) : null}
                  onOpen={() => setOpened((now) => (now === name ? null : name))}
                  onMove={(by) => rowDrag.move(name, by)}
                  onRemove={() => remove(name)}
                  onPaint={(color) => void paints.paint(name, color)}
                />
              </Fold>
            </div>
          ))}
        </div>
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
  isOpen,
  grip,
  onOpen,
  onMove,
  onRemove,
  onPaint,
}: {
  tag: Tag;
  isOpen: boolean;
  /** What makes the grip drag the row; null when there is nowhere to move it. */
  grip: ReturnType<ReturnType<typeof useRowDrag>["grip"]> | null;
  onOpen: () => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onPaint: (color: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      onKeyDown={(e) => {
        if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        onMove(e.key === "ArrowUp" ? -1 : 1);
      }}
    >
      <div className="flex border-b border-border">
        {grip && (
          <span
            {...grip}
            title={t("entry.moveTag", { tag: tag.displayName })}
            className="flex w-7 shrink-0 cursor-grab touch-none items-center justify-center border-r border-border text-muted transition-colors duration-150 hover:bg-sunken hover:text-ink active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </span>
        )}
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={t("entry.pickTag", {
            tag: tag.displayName,
            colour: t(`entry.colours.${tag.color ?? "none"}` as "entry.colours.none"),
          })}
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
        <div className="flex flex-col gap-1.5 border-b border-border px-3 pb-3 pt-1.5">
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
            {t("entry.colours.none")}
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
