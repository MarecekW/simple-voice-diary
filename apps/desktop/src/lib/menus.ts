// The app's menus: everything the console and the rail do, by name, with the keys that are safe to
// give a menu. Space, the arrows and Return are the window's own keys (`keys.ts`): a menu would
// take them from a field being typed in, so their items name them instead.
import { Menu, MenuItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";
import i18n from "i18next";

import { playback } from "../player/state";
import { appState } from "./app-state";
import { core } from "./ipc";
import { press } from "./keys";
import { searchActions } from "./search";
import { type Place, uiActions } from "./ui";

const RATES = [1, 1.25, 1.5, 2];

const t = (key: string) => i18n.t(key);
const isOpen = () => {
  const account = appState.get()?.account;
  return account !== null && account !== undefined && !account.mustChangePassword;
};

async function item(text: string, action: () => void, accelerator?: string) {
  return MenuItem.new({ text, action, accelerator, enabled: isOpen() });
}

/** Builds the menus and keeps what may be chosen in step with the app. */
export async function installMenus(mac: boolean): Promise<void> {
  // From a closed window too: the diary comes forward on the place.
  const go = (place: Place) => () => {
    void core.openDiary();
    uiActions.go(place);
  };
  const settings = await item(t("menus.settings"), go("settings"), "CmdOrCtrl+,");
  const separator = () => PredefinedMenuItem.new({ item: "Separator" });

  const playbackItems = [
    await item(t("menus.playPause"), () => press("playPause")),
    await item(t("menus.stop"), () => press("stop"), "CmdOrCtrl+."),
    await separator(),
    await item(t("menus.back15"), () => press("back15")),
    await item(t("menus.forward15"), () => press("forward15")),
    await item(t("menus.previous"), () => press("previous")),
    await item(t("menus.next"), () => press("next")),
    await separator(),
    ...(await Promise.all(
      RATES.map((rate) => item(`${String(rate)}×`, () => playback.setRate(rate))),
    )),
  ];
  const record = await item(t("menubar.record"), () => void core.toggleRecording(), "CmdOrCtrl+R");
  const saveAndName = await item(
    t("menus.saveAndName"),
    () => void core.stopRecording("saveAndName"),
    "CmdOrCtrl+Shift+R",
  );
  // No key: a discarded recording is gone, and a key is pressed by mistake.
  const discard = await item(t("menus.discard"), () => void core.stopRecording("discard"));
  const server = await item(t("menus.server"), go("admin"), "CmdOrCtrl+5");
  const goItems = [
    await item(t("menus.diary"), go("diary"), "CmdOrCtrl+1"),
    await item(t("menus.trash"), go("trash"), "CmdOrCtrl+2"),
    await item(t("menus.sync"), go("sync"), "CmdOrCtrl+3"),
    await item(t("menus.devices"), go("devices"), "CmdOrCtrl+4"),
    server,
    await separator(),
    await item(t("menus.editEntry"), () => press("inspect"), "CmdOrCtrl+I"),
  ];

  const app = await Submenu.new({
    text: t("app.name"),
    items: [
      await PredefinedMenuItem.new({ item: { About: null } }),
      await separator(),
      settings,
      await separator(),
      await PredefinedMenuItem.new({ item: "Services" }),
      await separator(),
      await PredefinedMenuItem.new({ item: "Hide" }),
      await PredefinedMenuItem.new({ item: "HideOthers" }),
      await PredefinedMenuItem.new({ item: "ShowAll" }),
      await separator(),
      await PredefinedMenuItem.new({ item: "Quit" }),
    ],
  });
  const find = await item(
    t("menus.find"),
    () => {
      void core.openDiary();
      searchActions.open();
    },
    "CmdOrCtrl+F",
  );
  // The fields need the system's editing keys (⌘C, ⌘V…), which come from this menu.
  const edit = await Submenu.new({
    text: t("menus.edit"),
    items: [
      ...(await Promise.all(
        (["Undo", "Redo", "Separator", "Cut", "Copy", "Paste", "SelectAll"] as const).map((name) =>
          PredefinedMenuItem.new({ item: name }),
        ),
      )),
      await separator(),
      find,
    ],
  });
  const menus = [
    ...(mac ? [app] : []),
    edit,
    await Submenu.new({ text: t("menus.playback"), items: playbackItems }),
    await Submenu.new({ text: t("menus.record"), items: [record, saveAndName, discard] }),
    await Submenu.new({ text: t("menus.go"), items: goItems }),
    ...(mac
      ? [
          await Submenu.new({
            text: t("menus.window"),
            items: [
              await PredefinedMenuItem.new({ item: "Minimize" }),
              await PredefinedMenuItem.new({ item: "Maximize" }),
              await separator(),
              await PredefinedMenuItem.new({ item: "BringAllToFront" }),
            ],
          }),
        ]
      : [settings]),
  ];
  const menu = await Menu.new({ items: menus });
  await (mac ? menu.setAsAppMenu() : menu.setAsWindowMenu());

  const everything = [settings, ...playbackItems, record, ...goItems].filter(
    (entry): entry is MenuItem => entry instanceof MenuItem,
  );
  let shown = "";
  const follow = () => {
    const state = appState.get();
    const open = isOpen();
    const recording = state?.recording !== null && state?.recording !== undefined;
    const admin = state?.account?.isAdmin ?? false;
    const now = `${String(open)}${String(recording)}${String(admin)}`;
    if (now === shown) return;
    shown = now;
    for (const entry of everything) void entry.setEnabled(open);
    void server.setEnabled(open && admin);
    void record.setText(t(recording ? "menubar.stop" : "menubar.record"));
    void saveAndName.setEnabled(open && recording);
    void discard.setEnabled(open && recording);
    void find.setEnabled(open && !recording);
  };
  follow();
  appState.subscribe(follow);
}
