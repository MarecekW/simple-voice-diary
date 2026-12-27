// The row menus and dialogs, drawn by the app on solid plates.
import { clsx } from "clsx";
import { Ellipsis } from "lucide-react";
import { useState } from "react";

import { type RowMenu, type Tone, chrome, chromeActions } from "../lib/chrome";
import { useLastOpen } from "../lib/last-open";
import { useStore } from "../lib/store";

const TONE: Record<Tone, string> = {
  plain: "text-ink bg-ink",
  ok: "text-ok bg-ok",
  warn: "text-accent bg-accent",
  info: "text-info bg-info",
  share: "text-share bg-share",
  save: "text-save bg-save",
  danger: "text-record bg-record",
};
const ROW = 36;

/** A row menu's height as the overlay draws it, for opening one above its key. */
export function menuHeight(menu: RowMenu): number {
  return (menu.subtitle === undefined ? 38 : 52) + menu.actions.length * (ROW + 4) + 10;
}

function PointerMenu({ menu }: { menu: RowMenu }) {
  // The action pressed once that asks to be pressed again.
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <div
      className="flex flex-col gap-1 rounded-card border border-wall-edge bg-card p-1.5 shadow-[0_4px_20px_rgba(0,0,0,0.28)]"
      style={{ width: menu.width ?? 248 }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className={clsx(
          "flex flex-col justify-center gap-px px-2",
          menu.subtitle === undefined ? "h-6" : "h-[38px]",
        )}
      >
        <span className="truncate text-caption font-semibold text-ink">{menu.title}</span>
        {menu.subtitle !== undefined && (
          <span className="truncate font-mono text-[11px] text-muted">{menu.subtitle}</span>
        )}
      </div>
      {menu.actions.map((action) => {
        const [ink, edge] = TONE[action.tone ?? "plain"].split(" ");
        const asked = action.again !== undefined && asking === action.id ? action.again : null;
        return (
          <button
            key={action.id}
            type="button"
            disabled={action.isOff}
            onClick={() => {
              if (action.again !== undefined && asking !== action.id) {
                setAsking(action.id);
                return;
              }
              chromeActions.closeMenu();
              action.run();
            }}
            className={clsx(
              "relative flex shrink-0 items-center gap-2.5 overflow-hidden rounded-block border bg-surface px-2.5 text-left transition-colors duration-[180ms] ease-out enabled:hover:bg-sunken disabled:opacity-45",
              asked ? "border-record-edge" : "border-border",
            )}
            style={{ height: ROW }}
          >
            {/* The coloured edge says what kind of action it is; asked again, it fills the row. */}
            <span
              className={clsx(
                "absolute inset-y-0 left-0 transition-[width] duration-[180ms] ease-out",
                edge,
              )}
              style={{ width: asked ? "100%" : 3 }}
            />
            <span
              className={clsx(
                "relative flex w-5 justify-center transition-colors duration-[180ms] ease-out [&_svg]:size-3.5",
                asked ? "text-on-record" : ink,
              )}
            >
              {asked?.icon ?? action.icon}
            </span>
            <span
              className={clsx(
                "relative text-body font-medium transition-colors duration-[180ms] ease-out",
                asked ? "text-on-record" : "text-ink",
              )}
            >
              {asked?.label ?? action.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Draws what the chrome holds over the whole window. */
export function ChromeOverlay() {
  const { menu: openMenu, dialog: openDialog } = useStore(chrome);
  const [menu, menuGone] = useLastOpen(openMenu);
  const [dialog, dialogGone] = useLastOpen(openDialog);
  const width = window.innerWidth;
  const height = window.innerHeight;
  return (
    <div className="pointer-events-none fixed inset-0 z-50">
      <div
        className={clsx(
          "absolute inset-0 flex items-center justify-center bg-scrim transition-opacity duration-150 ease-out",
          // It takes the clicks only while a dialog is up: faded out, it lets every click through.
          openDialog ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        )}
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && !openDialog) dialogGone();
        }}
      >
        {dialog && (
          <div
            key={dialog.id}
            className="flex w-[440px] flex-col gap-3.5 rounded-card border border-wall-edge bg-card p-[18px] shadow-[0_6px_36px_rgba(0,0,0,0.3)]"
          >
            <div className="flex flex-col gap-0.5">
              <h2 className="truncate text-title font-bold text-ink">{dialog.title}</h2>
              {dialog.subtitle !== undefined && (
                <p className="line-clamp-2 text-caption text-muted">{dialog.subtitle}</p>
              )}
            </div>
            {dialog.content}
          </div>
        )}
      </div>
      {menu && (
        // A click anywhere else closes the menu and does nothing more.
        <div
          className={clsx(
            "absolute inset-0 transition-opacity duration-[120ms] ease-out",
            openMenu
              ? "pointer-events-auto animate-[fade_120ms_ease-out]"
              : "pointer-events-none opacity-0",
          )}
          onMouseDown={() => chromeActions.closeMenu()}
          onContextMenu={(e) => e.preventDefault()}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && !openMenu) menuGone();
          }}
        >
          <div
            className="absolute"
            style={{
              // Kept inside the window: it opens downward and to the right unless there is no room.
              left: Math.min(Math.max(8, menu.x), width - (menu.menu.width ?? 248) - 8),
              top:
                menu.y + menuHeight(menu.menu) + 8 > height
                  ? Math.max(8, menu.y - menuHeight(menu.menu))
                  : menu.y,
            }}
          >
            {/* Each opening is a new menu: nothing pressed once in the last is carried over. */}
            <PointerMenu
              key={`${menu.menu.id}:${String(menu.x)}:${String(menu.y)}`}
              menu={menu.menu}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** The three dots at the end of a row. They open the row's menu under themselves. */
export function DotsKey({
  label,
  inkClass = "text-muted",
  menu,
}: {
  label: string;
  inkClass?: string;
  menu: () => RowMenu;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        const frame = e.currentTarget.getBoundingClientRect();
        const opened = menu();
        chromeActions.open(opened, frame.right - (opened.width ?? 248), frame.bottom + 2);
      }}
      className={clsx(
        "group relative flex h-7 w-8 items-center justify-center rounded-control",
        inkClass,
      )}
    >
      {/* Under the pointer the dots get a plate in their own ink, so it shows on any colour. */}
      <span className="pointer-events-none absolute inset-0 rounded-control bg-current opacity-0 transition-opacity duration-[120ms] group-hover:opacity-[0.14]" />
      <Ellipsis className="relative size-[17px]" strokeWidth={2.4} />
    </button>
  );
}

/** Lets the right mouse button open this row's menu at the pointer. */
export function rowMenuHandlers(id: string, menu: () => RowMenu) {
  return {
    onMouseMove: (e: React.MouseEvent) =>
      chromeActions.setHover({ id, x: e.clientX, y: e.clientY, menu }),
    onMouseLeave: () => chromeActions.setHover(null, id),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      chromeActions.setHover({ id, x: e.clientX, y: e.clientY, menu });
      chromeActions.openHovered(e.clientX, e.clientY);
    },
  };
}
