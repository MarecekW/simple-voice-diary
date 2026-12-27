// The app's controls: hard keys raised on a wall that sink when pressed, flat keys that only
// darken, state as a word with a mark.
import { clsx } from "clsx";
import { Check, Square } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useId } from "react";

export type KeyKind = "hard" | "accent" | "record" | "info" | "flat" | "ghost";

const FACE: Record<KeyKind, string> = {
  hard: "bg-card",
  flat: "bg-card",
  accent: "bg-accent",
  record: "bg-record",
  info: "bg-info-soft",
  ghost: "bg-transparent",
};
const EDGE: Record<KeyKind, string> = {
  hard: "border-wall-edge",
  info: "border-wall-edge",
  accent: "border-accent-edge",
  record: "border-record-edge",
  flat: "border-border",
  ghost: "border-transparent",
};
const WALL: Record<KeyKind, string> = {
  hard: "bg-wall",
  info: "bg-wall",
  accent: "bg-accent-edge",
  record: "bg-record-edge",
  flat: "bg-transparent",
  ghost: "bg-transparent",
};
const INK: Record<KeyKind, string> = {
  hard: "text-ink",
  flat: "text-ink",
  accent: "text-on-accent",
  record: "text-on-record",
  info: "text-info",
  ghost: "text-muted",
};

interface KeyProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  kind?: KeyKind;
  height?: number;
  /** A fixed width (a square key with a symbol); without one it is as wide as its label. */
  width?: number;
  fills?: boolean;
  inset?: number;
  fontSize?: number;
  className?: string;
}

/**
 * A key. A raised one keeps one height: pressing moves its face down into the wall, so the
 * key's whole height never changes and nothing under it moves. A key that changes what it
 * is fades, never jumps.
 */
export function Key({
  kind = "hard",
  height = 36,
  width,
  fills = false,
  inset = 14,
  fontSize = 15,
  className,
  children,
  ...rest
}: KeyProps) {
  const raised = kind !== "flat" && kind !== "ghost";
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        "key group relative flex shrink-0 select-none flex-col rounded-block outline-none transition-opacity duration-[180ms] ease-out disabled:opacity-45",
        raised ? "key-raised" : "",
        fills && "flex-1",
        className,
      )}
      // A key that fills takes the room along a row; in a column, `flex-1` would set its
      // height instead, so the height is held both ways. The face fills the key as a flex
      // item: a percentage height is not resolved inside a key sized by its parent's flex.
      style={{ height, minHeight: height, maxHeight: height, width }}
    >
      {/* The wall stands below the face's top edge: a pressed face sinks into it, and above
          it there is only what the key stands on, as with a real key. */}
      {raised && (
        <span className={clsx("absolute inset-x-0 bottom-0 top-[3px] rounded-block", WALL[kind])} />
      )}
      <span
        className={clsx(
          "key-face relative flex min-h-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-block border font-semibold transition-[background-color,border-color,color,transform,height] duration-[180ms] ease-out",
          FACE[kind],
          EDGE[kind],
          INK[kind],
          !raised && "group-active:bg-border",
        )}
        style={{
          fontSize,
          paddingLeft: width === undefined ? inset : 0,
          paddingRight: width === undefined ? inset : 0,
        }}
      >
        <span className="pointer-events-none absolute inset-0 rounded-block bg-ink opacity-0 transition-opacity duration-[120ms] group-hover:group-enabled:opacity-[0.07] group-active:opacity-0" />
        {children}
      </span>
    </button>
  );
}

export type ChipTone = "neutral" | "ok" | "warn" | "error";
const CHIP: Record<ChipTone, string> = {
  neutral: "bg-muted",
  ok: "bg-ok",
  warn: "bg-accent",
  error: "bg-danger",
};

/** A piece of state: always a word with a mark, never colour alone. */
export function Chip({ label, tone = "neutral" }: { label: string; tone?: ChipTone }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={clsx("size-2 rounded-[2px] transition-colors duration-200", CHIP[tone])} />
      <span className="text-caption font-medium text-ink">{label}</span>
    </span>
  );
}

/** A group of lines under a small heading: a flat bordered plate, the app's one container. */
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="px-1 text-caption font-semibold uppercase tracking-[0.4px] text-muted">
        {title}
      </h3>
      <div className="flex w-full flex-col rounded-block border border-border bg-card">
        {children}
      </div>
    </section>
  );
}

/** One line of a panel: a label and what it is, with a hairline under all but the last. */
export function Line({
  label,
  value,
  isLast = false,
  children,
}: {
  label: string;
  value?: string;
  isLast?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={clsx("flex h-10 items-center gap-3 px-3", !isLast && "border-b border-border")}>
      <span className="text-body text-muted">{label}</span>
      <span className="min-w-2 flex-1" />
      {value !== undefined ? (
        <span className="font-mono text-caption text-ink tabular-nums">{value}</span>
      ) : (
        children
      )}
    </div>
  );
}

/** One of a few: a row of keys of which the chosen one is lit. */
export function Segments<T>({
  options,
  selection,
  choose,
}: {
  options: { value: T; label: string }[];
  selection: T;
  choose: (value: T) => void;
}) {
  return (
    <div className="flex gap-2 p-2">
      {options.map((option) => (
        <Key
          key={option.label}
          kind={option.value === selection ? "accent" : "flat"}
          fills
          onClick={() => choose(option.value)}
        >
          {option.label}
        </Key>
      ))}
    </div>
  );
}

/** A setting that is on or off: a line with a tick box. */
export function Toggle({
  label,
  isOn,
  isLast = false,
  change,
}: {
  label: string;
  isOn: boolean;
  isLast?: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => change(!isOn)}
      className={clsx(
        "flex h-10 w-full items-center gap-3 px-3 text-left",
        !isLast && "border-b border-border",
      )}
    >
      <span className="flex-1 text-body text-ink">{label}</span>
      <span
        className={clsx(
          "relative size-5 transition-colors duration-150",
          isOn ? "text-ok" : "text-muted",
        )}
      >
        <Square className="absolute inset-0 size-5" strokeWidth={1.6} />
        <Check
          className={clsx(
            "absolute inset-[3px] size-3.5 transition-opacity duration-150",
            isOn ? "opacity-100" : "opacity-0",
          )}
          strokeWidth={2.4}
        />
      </span>
    </button>
  );
}

/** A text field on a panel: a step back from it, like the console's display. */
export function Field({
  label,
  value,
  onChange,
  isSecret = false,
  isMono = false,
  note,
  isError = false,
  submit,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  isSecret?: boolean;
  isMono?: boolean;
  note?: string;
  isError?: boolean;
  submit?: () => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-caption font-medium text-muted">
        {label}
      </label>
      <input
        id={id}
        type={isSecret ? "password" : "text"}
        value={value}
        autoFocus={autoFocus}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit?.();
        }}
        className={clsx(
          "h-9 select-text rounded-control border bg-surface px-2.5 text-ink outline-none transition-colors duration-150 focus:border-accent",
          isMono ? "font-mono text-body" : "text-body",
          isError ? "border-danger" : "border-border",
        )}
      />
      {/* The line under the field has a fixed height, so showing it shifts nothing. */}
      <span
        className={clsx(
          "h-4 truncate text-caption leading-4",
          isError ? "text-danger" : "text-muted",
        )}
      >
        {note ?? " "}
      </span>
    </div>
  );
}

/** A part of the window's own chrome: dragging it moves the window. */
export const dragRegion = { "data-tauri-drag-region": true } as const;

/** The bar at the top of a place: its name, and the place's own keys at the right. */
export function PlaceBar({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div
      {...dragRegion}
      className="flex h-[52px] shrink-0 items-center gap-3 border-b border-border bg-surface px-5"
    >
      <h1 {...dragRegion} className="truncate text-title font-bold text-ink">
        {title}
      </h1>
      <span {...dragRegion} className="flex-1" />
      {children}
    </div>
  );
}

/** A place's content in two columns when there is room for two, else in one. */
export function Columns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="columns-place flex w-full items-start gap-5">
      <div className="flex min-w-0 max-w-[480px] flex-1 flex-col gap-4">{left}</div>
      <div className="flex min-w-0 max-w-[480px] flex-1 flex-col gap-4">{right}</div>
    </div>
  );
}
