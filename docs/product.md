# Product

A self-hosted voice journal. You record short voice notes during the day; each is pinned to a time and shows in one timeline, newest first. Later, on a walk or a bus, you play a day back in order, like a tape.

## Principles

1. **Authentic and yours.** The stored content of a recording is never modified: no trimming, silence removal, noise reduction or speed and pitch changes. Converting every recording to one storage format is fine. Volume and speed are changed **in the player** only. The app never generates speech, and **titles, notes and tags are always written by the user**: the app never suggests or fills them in.
2. **Capture is fastest.** A quick note is one gesture: press and hold, speak, let go. Title, note and tags are optional, always. The app opens to something usable at once and never makes the user wait to record.
3. **Never lose a recording.** A recording survives app kills, reboots, empty batteries, interruptions, offline periods, accidental deletes (for 30 days) and server errors.
4. **Offline first.** Recording and playback never need the server. Sync catches up later.
5. **Self-hosted and private.** One Docker container on the user's own hardware, reachable over a VPN or the operator's own domain. No third-party services, no telemetry, no outbound calls.
6. **Several users, fully separate.** One server can host a family or friends. Each diary is private to its owner; there is no sharing between users. The owner can hand a recording to another app (a message, a folder): that is their own copy leaving the diary.
7. **A journal only.** Not notes, tasks or kanban.
8. **Simple to run.** One small image, one data folder, no Redis, Postgres or GPU. A backup is a folder copy.

## Words

| Term               | Meaning                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| **Entry**          | One recording on the timeline.                                                                                  |
| **Pinned time**    | Where the entry sits on the timeline (`pinnedAt`, `pinnedTz`, `pinnedLocalDate`). Freely editable.              |
| **Recorded time**  | When the audio was captured (`recordedAt`). Set once.                                                           |
| **Recorded later** | Pinned and recorded times more than 30 minutes apart, for an entry pinned in the past. Computed, never stored.  |
| **Future note**    | An entry pinned in the future at the moment it is viewed. It is left out of playback until its time has passed. |
| **Capture file**   | What a device records and uploads: crash-safe ADTS AAC.                                                         |
| **Stored audio**   | The server's `.m4a` made from the capture, which is what is kept, played and exported.                          |
| **Trash**          | Deleted entries, restorable for `TRASH_RETENTION_DAYS` (30), then purged for good.                              |
| **Operator**       | Whoever runs the server. The first account is its admin.                                                        |

## Users

- **Admin:** the first registered user. Manages users and sees the server's status. Has a diary like everyone else.
- **Member:** has a diary and manages their own devices.

**Onboarding.**

1. While the server has no users, registration is open: the sign-in screen asks the server (`GET /setup/status`) and offers "Create the first account", which becomes the admin. Registration closes as soon as one user exists, so an operator who exposes a fresh server should create that account right away.
2. The admin creates further users (username, display name, temporary password). The user changes the password at first sign-in.
3. A lost admin password: `docker exec <container> diary reset-password <username>` prints a new temporary one.
4. A password reset (by an admin or the command) signs that user out everywhere. Unsynced recordings stay on their devices and sync after the next sign-in.

**Privacy.** Every entry, tag and file belongs to one user, and every query is scoped by user in one repository layer. Something that belongs to another user answers `404`, never `403`, so a user cannot tell it exists. The admin sees counts and storage, never another user's entries. Settings → About says it plainly: entries are private from other users, not from the person who runs the server, who has access to its files.

**Authentication** is by device token only: `POST /auth/login` returns a long-lived opaque token (only its SHA-256 is stored), sent as `Authorization: Bearer`. No cookies, no browser sessions. Devices are listed with name, platform, version and last-seen time, and can be revoked. A revoked or reset token answers `401`; the app shows "signed out", keeps everything unsynced and sends it after the next sign-in as the same user. Changing your own password signs every other device out; the device that made the change stays signed in.

**A read-only sign-in** (`readOnly` at sign-in) is for a companion that only shows and plays the diary, such as a plugin in another app. Its token can fetch the changes, download recordings and sign itself out; everything else is refused. It is listed under Devices like any other, and can be signed out there.

**Per-user settings** are synced: display name, time zone, the pause between entries, transition sounds, loudness matching, theme.

**Storage** is about 0.5 MB per minute of audio, so 1–2 GB a year for heavy use.

## Features

### Recording

- **Hold to record** on the phone: press and hold REC and recording starts at once; let go and it is saved. A tap does nothing but show a hint. A hold under **one second** saves nothing, so a mis-press leaves no entry.
- **The held key is a joystick.** While recording, a panel covers the lower part of the screen with the counter and the level meter. **Left** is the trash (discard), **up** the lock (hands-free), **right** the pencil (save and open the entry to name it). **A target acts only when the finger lets go on it**: sliding onto it lights it, sliding back puts it out. Once locked, the trash and the pencil take one press each and REC is Stop. **A discarded recording is gone at once, with no undo.**
- **The entry being recorded shows at the top of the list in red** and becomes an ordinary entry when saved.
- **There is no pause.** Letting go ends the entry; holding again starts the next. Entries are cheap.
- Recording stops playback; the two never run together. The recorder is prepared before REC can be pressed, so there is no start-up delay.
- **A live waveform** shows capture on every platform, with the elapsed time.
- Recording goes on with the screen locked or the app in the background. The phone can keep its screen on while recording (Settings → App, off by default, this device only).
- **Crash-safe capture:** if the app or device dies mid-recording, the audio up to that point is saved as an entry at the next launch. Nothing is written into it and nothing is said about it.
- **Interruptions** (a phone call, another app taking the microphone, a change of audio device) never lose what was recorded. A call that only rings can be ignored and the recording goes on; picking it up ends and saves the recording ([architecture](architecture.md#interruptions)).
- **Voice or Hi-Fi quality**, switched in MORE on the phone and the desktop: Voice is made for speech, Hi-Fi (three times the size) for singing and instruments. The choice belongs to the device, stays until it is changed, and cannot be changed while recording. The display carries a HI-FI badge while it is on.
- **Low storage:** the app warns when space is low and refuses to start when there is not room for a minute. A write that fails mid-recording saves what exists.
- **The longest recording is 8 hours.** The apps stop and save just under the upload limit or five minutes before 8 hours, whichever comes first.
- **Android:** a home-screen widget (a 3×1 bar with a still counter and the record key) and a launcher shortcut "Record", both opening the app straight into a locked recording (a widget cannot see a hold).
- **Desktop:** a global hotkey, none until one is chosen in Settings: **held, it records until let go; pressed briefly, it records hands-free until the next press.** In the window, **a click on REC starts a hands-free recording and a second click saves it**, with the trash and the pencil beside it. The menu-bar mark shows that a recording runs and its panel shows and ends it; the panel also pauses what plays, goes on with it, and has an arrow to the diary. Quitting is in the mark's menu, under the right mouse button. A recording the hotkey could not start (no microphone, signed out, no space) brings the diary forward, whose display says why.

### Browsing

- **One timeline** on every client: an endless list of all entries, **the newest at the top**, with a heading for each day. Future notes stand above a now-line. A **date scrubber** at the right edge shows the date while scrolling and can be grabbed to move fast. Each entry has its time in a column at the left and a card beside it.
- **A card is as tall as the recording is long, but not in proportion**, so one long entry does not bury the short ones, and never too low for its name, its tags and a line of its note, whatever the size of the system's text. The first tag with a colour tints the card. An entry something is happening to takes the colour of the deck's lamp (red recording, green playing, amber paused); while it plays, the played part is tinted up a line that climbs the card, with the elapsed time in the time column. A line under the oldest entry says this is where the diary began.
- **The time shown** is the entry's local time in its own zone, the time its clock read; no zone is shown and nothing about places is collected. After travelling, an entry can show an earlier time than the one below it; the order is still the order they were made in.
- **Search** finds entries by tags and by text. Every tag picked must be on the entry, and every word typed must be in its name or its note; either place can be left out ("Look in"). Capitals and accents do not matter. Each tag says how many entries asking for it as well would leave. What was found stays a timeline under its days, with the words marked, and says how many entries can be played and how long they are together. Starting a recording closes the search, and none can be opened while one runs. It works on the device, without the server, and is not kept once the app is closed.
- **The entry:** name, note, tags and their colours, the pinned time (editable), recorded time, length, sync state. Each tag has a row that shows its colour, and opens the colours under it: the colour is the tag's, so it changes on every entry that has it. The rows can be dragged into another order, which belongs to this entry: the first tag with a colour gives the card its colour. Known tags are offered with their colours, and typing narrows them.
- **Sync state is visible:** an entry not yet uploaded says "on this device only"; a global sync lamp leads to a page with what is waiting, what is stored on the device and the recent syncs.
- **Recently deleted:** deleting an entry moves it to the trash, where it can be listened to, restored or opened until it is purged (30 days by default). On the phone's entry and in the desktop's row menu, Delete asks once more in place ("Again to delete") and the second press deletes.
- **Rows with more than one action keep them behind three dots** (the trash, users, devices): a sheet or menu with the row's name and its actions, each edged in the colour of what it does (green gives, amber resets, red takes away). The sheet is the confirmation; nothing there asks twice.
- **The first run asks for what the app needs, with the reason beside each:** the microphone, and notifications (how Android shows recording or playback with the screen off). Neither blocks the way forward.

### Playback

- **On the phone, a tap on an entry plays from it to the end of the day; a tap on the playing one pauses it.** PLAY on the deck plays the latest day from its start. **A hold brings the entry to the front** of a darkened list with Share, Save audio, Edit and Delete under it; a tap elsewhere puts it back. In front, the playing entry's elapsed-time bubble drags the playhead. An entry brought to the front plays on its own: nothing follows it.
- **On the desktop**, a click plays from the entry and selects it; the entry's actions are behind its three dots and under the right mouse button, and editing happens in the inspector beside the list.
- **While something is looked for, what was found plays as one tape:** PLAY starts at its oldest entry and stops after its last; a tap or click on one plays from it on. The display says which one of them plays and what was looked for. As in any music player, searching never changes what is loaded: PLAY after PAUSE goes on with the same entry, and changing or closing the search leaves playback alone.
- Entries play in pinned order, **leaving out future notes** and entries deleted meanwhile.
- **Transition sounds**, cut from a recording of a cassette deck: a short one (under a second) between entries of a day, a longer one (under two seconds) into another day. Settings: on or off, volume, the pause between entries (1 s by default; never shorter than the sound). Never mixed into stored audio.
- **Loudness matching** (on by default): the server measures each entry's loudness and the player turns louder entries down, so a phone note and a desktop note sound about equally loud. Volume only goes down.
- **Speed and seeking.** On the phone, holding the deck's display raises a row of keys: 15, 10 and 5 seconds back, and the speeds 1×, 1.25×, 1.5× and 2×. **A key is chosen by sliding the finger up onto it**: a rewind key acts as the finger arrives on it; a speed is heard while the finger is on it and kept if it lets go there. Holding NEXT raises BACK above it, which works the same way. MORE has tick boxes to play the next entry automatically (on) and the next day (off). On the desktop all of these are keys of the console, and the display's seek bar jumps where it is clicked or dragged.
- **NEXT** goes on as if the entry had ended: the step between entries (the pause, and the sound when it is on), then the next entry; on a day's last entry it goes into the next day, whatever the autoplay settings say, since it was asked for by hand. On the last entry a search found, it stops.
- Playback pauses when headphones disconnect or another app takes audio focus, and resumes after a short interruption such as a navigation prompt.
- System media controls: the Android lock screen and notification; Now Playing and media keys on the Mac.
- **The apps play local files.** Audio of the last 60 days is kept on each device, plus whatever is played; older audio is fetched when needed.

### Sharing one recording

On the phone, a held entry has **Share** (the system's share sheet) and **Save audio** (a folder the user picks); on the desktop the entry's menu has **Save Audio…** and, on the Mac, **Share…**. The file is the one the player plays: the server's `.m4a`, or before the server has it, the capture made on that device (`.aac`). It is named as the export names it (`2026-11-10_08-00_Morning.m4a`; `spec/rules/file-names.json` holds the server and both apps to one rule). When the audio is neither on the device nor reachable, both are dimmed.

### Settings and admin

- **Per user:** password, devices, time zone, theme, the pause between entries, transition sounds, loudness matching, sync status.
- **Admin** (admins only): users with counts and storage only, create a user, disable and enable, reset a password, change a role, server status (version, disk use, job queue).
- **Updates:** a server newer than the app means a newer app exists, and Settings says so with a key to the release; an app too old for its server says "Update needed" and keeps recording ([sync](sync.md#versions)).

### Export

`GET /export` streams a ZIP of all the user's data: the audio files (`YYYY-MM-DD_HH-mm_<title>.m4a`), `entries.json`, and one Markdown file per day with titles, notes and tags. The trash is left out; entries without stored audio are listed with `audioFile: null`.

## Not in scope

- Text-to-speech, AI summaries read aloud, voice cloning, ever.
- AI-generated or AI-suggested titles, tags, summaries or "insights".
- Modifying the stored content of a recording.
- Sharing between users.
- Tasks, kanban, general notes, public or social features.
