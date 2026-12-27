# Design

**The feeling:** a well-made instrument. Functional, calm and precise, the way good industrial software is: you always see what state it is in, and the control you need is where your hand already is. It is still a private diary, so the palette is warm, not cold.

**References:**

- **MikroTik RouterOS 7** (WinBox 4, WebFig) and **Fanuc machine controls** for the visual language: flat solid panels, crisp borders, compact rows, clear grouping, state shown plainly, primary controls large and unmistakable.
- **Sony stereos** for the hi-fi details: transport symbols, small capital legends on keys, keys in groups, a display window with a counter and a level meter.
- **The iPhone and Samsung voice recorders** (and chat apps' voice messages) for how the phone app behaves: where keys sit, what a tap and a hold on an entry do, how a recording looks.
- **Not macOS's look:** no glass panels, no vibrancy. Blur is fine where it gives depth, such as the darkened backdrop behind the sign-in card.

## Principles

- **Solid, flat surfaces with crisp borders.** Depth comes from a border and a small tonal step (surface → card → sunken), not from shadows. Light and dark themes.
- **Warm colours:** warm neutral surfaces, near-black warm text, an amber accent, golden brown as the brand tone.
- **Small radii:** 4 px on controls, 6–8 px on blocks and cards. Pills only for chips.
- **Dense but legible.** Compact rows and tight spacing where things are listed; generous size where the hand acts (record, play, transport). Touch targets at least 48 dp.
- **State is always visible.** Recording, uploading, "on this device only", offline, a sync error: each has a plain indicator in a fixed place, with a word as well as a colour.
- **Amber is the accent:** the now-line, what is playing, the primary action. **Red means recording** (and deleting). Other semantic colours only for state. A coloured edge or mark must mean something; the same colour on every row is noise.
- **Hard keys.** The primary, commit and destructive actions are raised keys with a solid face, a 1 px dark outline and a 3 px wall underneath, which travel down when pressed. Utility actions are flat. The record key is the largest hard key on screen. `apps/mobile/src/components/ui/button.tsx` is the model for both platforms.
- **The record key is a squared red hard key**, modest in size (about 64 × 44), always in the same place: the middle of the deck. Record is always one press away and the most prominent control.
- **Numbers are tabular.** Times, durations and counters use tabular or monospaced digits and never shift as they change. Inter for text, Geist Mono for numbers (the desktop uses the system's fonts).
- **Nothing shifts.** Controls keep their size and place across states; only their meaning changes. The record key becomes Stop where it stands; the trash and the pencil light up where they always are; areas whose text changes have a fixed size, and what is said in a display fits on its one line. A screen never reflows because something started, finished or loaded.
- **Only a failure pops up.** State and results are said in the display window (the phone) or the console (the desktop). A press whose action failed (a setting not saved, a device not renamed, audio not shared) is said in a toast from the top: a flat card with a red edge and mark, what failed and why, gone after 4 s, with the failure haptic on the phone. Nothing else pops up: no toast for success, for state (recording, offline, sync, an update) or for the network; a list that fails to load is said by the sync status, nothing else. Things of one kind look and sit alike.
- **It moves like a well-made native app:** smooth, with things that rise and settle; nothing may look low-frame-rate beside scrolling. What appears or goes (the scrubber's date, the recording panel, a menu) slides in and out over 120 to 180 ms. Every visible change of state fades or moves: a key that turns red, changes its words, lights up or goes out; hover, selection, tick boxes and lamps. It is built into the shared controls, so no screen has to remember it. Motion respects reduce-motion settings.
- **It responds.** Every input gives feedback the user can see or feel where it was pressed: a live waveform while recording, haptics on press, lock and release on the phone (`lib/haptics.ts`), the playing entry lit and moving. Two-press confirmations say "Click again" on the desktop and "Press again" on the phone.
- **It is fast.** Screens open at once from local data; no spinner stands between the user and recording or playback.
- **Plain words.** Short, direct labels; one friendly line where a screen is empty. A control whose meaning needs explaining is removed or rethought.
- **Accessibility:** WCAG AA contrast, full keyboard support on the desktop, screen reader labels.

**Tokens** live in `packages/tokens/tokens.json` and are generated for both apps (`npm run tokens:generate`): the React Native theme, CSS variables and a Tailwind preset. A kit component is never given a hand-set size or colour.

## The phone

- **The diary:** the timeline fills the screen, a top bar with the sync lamp, the search and the menu key (its colour continues under the status bar), and at the bottom **the deck**, laid out like a hi-fi transport.
- **Searching, the top bar itself becomes the field**, with the way out before it and the key that empties it after. Under it slide out a row of tags, each with its number (one that would leave nothing is dimmed in its place), then, once a text is typed, the places to look in as keys with a lamp each, and a line with how much was found. Android's Back closes the search, and the diary is where it was left.
- **Every other screen has the bar with its title and the way back.** The entry's page also has Done at the bottom, under the thumb; both do the same, since everything on it saves itself.
- **The deck's display window** is always there, with three rows: a lamp and a word for the state with which entry of its day is playing, and at the right the speed, when it is not the ordinary one; the entry's name with the whole width to itself; a segmented progress bar with the entry's length, and before it the HI-FI badge while recordings are made in that quality: a plate in the ink colour with its letters cut out, as on the face of a stereo (on the desktop it stands in the first row). With nothing loaded it reads like a stereo with no track (0/00, a dash for the name, zeros for the times); a field never goes blank.
- **The keys** under it, each with its symbol in its own colour and a small legend: PLAY/PAUSE (one key), STOP, REC, NEXT, MORE. MORE opens a sheet from the bottom of the screen, as tall as what is on it, the rest darkened (a tap there closes it), with the tick boxes (autoplay, the Hi-Fi quality) and large named keys for quick actions (play the next day, a random day).
- **While recording, recording is the only thing on screen:** the panel rises over the lower half, and the trash, lock and pencil targets are drawn alike, each with an arrow leading to it.
- **A held entry comes to the front** like a held message in a chat app: the list darkens behind it, the entry lifts and grows a little, its actions stand below it, and a tap elsewhere closes it.
- **An entry's tags are moved by holding a row** and dragging it: it lifts and stays under the finger, the others make room, and near an edge the page scrolls along. A swipe that begins on a row scrolls the page.
- **Every page that shows server data can be pulled down to refresh**; long pages are split into tabs.
- **Sign-in** is slides on one white card (what the app is, what it needs, the server, the account) over a drawn and blurred version of the diary, never a screenshot, so it fits any screen. Settings → About carries the version and the privacy line.
- Screens (`apps/mobile/src/app`): sign-in and `temporary-password`, the diary (`index`), `record` (the widget's and the shortcut's deep link), the entry (`entry/[id]`), `trash`, `sync`, `devices`, `settings` (tabs: account, playback, app), `admin` (admins only).

## The desktop window

The desktop app is a desktop app, never the phone's screen in a window: the same rules and look, its own layout for a pointer and a keyboard. When something moves from the phone to the desktop, its behaviour is ported and its layout designed again.

- **One window built for a wide screen**, at least 1120 × 640, in four columns:
  - a **rail** of places: Diary, Recently deleted, Devices, Server and users, the sync state as a lamp with a word, Settings;
  - the **place** in front: the timeline or one of the others. None covers another and nothing leads "back";
  - the **inspector**, there while an entry is edited, following the selection;
  - the **console**, always there and laid out like the face of a hi-fi: the display (playing: the entry, the counter and a seek bar to click or drag; recording: when it began, the running counter and the level), a second window with the note of the entry that plays (else the selected one), two rows of keys of one make (BACK, −15 s, PLAY/PAUSE, STOP, +15 s, NEXT; the four speeds each with a lamp, and MORE for what is set once), and at the bottom the recorder, whose three keys (trash, REC/STOP, pencil) never move.
- **Search** is one slim bar over the timeline. A click in the field or ⌘F folds the tags and, once a text is typed, where to look out under it, and the list moves down for them, so nothing found is ever covered; a click elsewhere or Escape folds them away. Picked tags stand in the field, before what is typed, with how much was found after it. A click on a card's tag looks for it. Return or ↓ goes to the first entry found, ⌫ in an empty field takes the last tag off, and the arrows and PLAY keep to what was found.
- **The places that show the diary** (the diary, Recently deleted) have a round arrow at the right of their bar that asks the server for what is new; it turns until that is done. Devices and Server have Refresh there, Sync has Sync now.
- **On the timeline** the day headings stay at the top while their day scrolls under them, a date tag travels with the scroll bar while scrolling, and the list keeps a readable width at the left.
- **An entry's tags are moved by the grip** at the left of each row, or with Alt and the up and down arrows; the row stays under the pointer and the others make room.
- **Everything used often is a key in front**; nothing is hidden in a More sheet and nothing covers the diary to change a setting. A row's menu opens at its three dots or under the right mouse button, drawn by the app; the few dialogs stand in the middle.
- **Keys** (Ctrl for ⌘ off the Mac): Space plays and pauses, ← → skip 15 s, ⌘← ⌘→ change entry, ↑ ↓ select, Return plays the selection, ⌘I edits it, ⌘⌫ deletes it, ⌘R records, ⌘F searches, Escape closes what is in front. The Playback, Record and Go menus name everything. Bare keys stand aside while a field is typed in, and a button reached with Tab is pressed with Space and Return until the pointer or the arrows are used.
- **What could not be done is said in a toast** at the top, under the place's bar and centred between the rail and the console, never over the console's keys: a flat card with a red edge for 4 s, lying over what is there so nothing shifts. State stays in the display and the places; success says nothing.
- **A press on REC is answered at once:** while the microphone opens, the lamp and REC's mark beat in red.
- **Settings of this computer:** show in the menu bar, show in the Dock (never both off: there would be no way to open the app), open at login, the global hotkey (none by default, since any default takes a key from another app; one another app holds is kept, Settings says so, and it is taken again once it is free), the microphone (the system's, or a chosen one; when that is not connected the system's records).

## Language

English only for now, but nothing is hard-coded: the apps use i18next JSON catalogs with ICU plurals (`apps/mobile/src/lib/i18n/locales/en.json`; the desktop reads it with its own wording laid over it in `apps/desktop/src/i18n/desktop.json`). Dates use the platform's locale APIs; times of day are 24-hour everywhere the apps write them (the system's own pickers keep the system's form). The server returns error codes, not sentences; the apps translate them.
