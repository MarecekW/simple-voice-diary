//! What the app shows, as the web views receive it: one value, sent whole on every change
//! (the `state` event). The diary's own records come separately (`diary_data`).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the display says after something happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Hint {
    #[default]
    None,
    Saved,
    Discarded,
    TooShort,
    EndedSaved,
    PermissionDenied,
    LowStorage,
    Failed,
    /// The microphone was just allowed in the system's dialog: the next press records.
    AllowedPressAgain,
    /// Nobody is signed in (or a temporary password waits): there is no diary to record into.
    SignInFirst,
    /// Nothing but digital silence for a second: Windows' privacy switch blocks the microphone.
    MicrophoneSilent,
}

/// Something the user asked for that could not be done: said once, in a toast.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Failure {
    /// An edit, a delete, a restore or a resend could not be kept in the diary.
    Edit,
    Delete,
    Restore,
    Resend,
    TagColor,
    /// The account's synced settings: the server did not take the change.
    Settings,
    /// The account's name: the server did not take it.
    Name,
    /// This computer's settings or its session could not be written to disk; the change
    /// holds until the app quits.
    NotKept,
    /// Signed out, but the session could not be removed from disk: the next launch may sign
    /// in with it again.
    SessionKept,
    /// An entry's audio, to share or save, could not be fetched (the server is reachable).
    AudioUnfetched,
    /// An entry's audio, to share or save, is not here and the server cannot be reached.
    AudioNotHere,
    /// The share picker could not be given the audio.
    Share,
    /// The audio could not be written where the user chose.
    SaveAudio,
}

/// The latest failure. Each has its own `id`, so the same failure twice is said twice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Failed {
    pub id: u32,
    pub what: Failure,
}

/// Whether the server can be talked to: yes; no, because this computer has no network; or
/// no, although it has one (the server is down, or the VPN that leads to it is off).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Reach {
    #[default]
    Ok,
    Offline,
    Unreachable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ServerStorage {
    #[default]
    Ok,
    Low,
    Full,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ServerInfo {
    pub version: String,
    pub at_ms: f64,
    pub ping_ms: u32,
}

/// One finished sync, for the Sync place. Kept for this run of the app only.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SyncRun {
    pub id: u32,
    pub at_ms: f64,
    pub seconds: f64,
    pub ok: bool,
    pub reach: Reach,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Problem {
    pub at_ms: f64,
    pub status: u16,
    pub code: String,
}

/// The signed-in account, without its token.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Account {
    pub server_url: String,
    pub username: String,
    pub display_name: String,
    pub is_admin: bool,
    pub must_change_password: bool,
    pub title_max_length: u32,
    pub note_max_length: u32,
    pub tag_max_length: u32,
    pub tags_per_entry: u32,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Recording {
    pub entry_id: String,
    /// When it began, in milliseconds since 1970, for the running counter.
    pub started_at_ms: f64,
    /// In the Hi-Fi quality. A recording keeps the one it began with.
    pub hifi: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum CacheWaiting {
    Offline,
    Space,
}

/// What is kept on this computer to play at once and offline.
#[derive(Debug, Clone, Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CacheStatus {
    /// Entries that can play without the server.
    pub playable: Vec<String>,
    pub copies: u32,
    pub bytes: f64,
    /// Older copies kept only because they were played lately.
    pub extra_count: u32,
    pub extra_bytes: f64,
    /// While fetching: done of total.
    pub fetching: Option<(u32, u32)>,
    pub waiting: Option<CacheWaiting>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Microphone {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Permission {
    Granted,
    Denied,
    NotAsked,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind", content = "version")]
#[ts(export)]
pub enum Update {
    Available(String),
    Needed(String),
}

/// This computer's own choices, not the account's.
#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Prefs {
    pub show_in_menu_bar: bool,
    pub show_in_dock: bool,
    /// `None` is the system's microphone. Its name is kept for when it is not connected.
    pub microphone: Option<Microphone>,
    /// Records in the Hi-Fi quality instead of the voice one, until it is switched off.
    pub hifi: bool,
    /// Days of recordings kept ready to play; `None` keeps all.
    pub cache_days: Option<u32>,
    /// The global hotkey, as the shortcut plugin writes it; `None` until one is chosen.
    pub hotkey: Option<String>,
    /// The address used last time, to fill the sign-in screen.
    pub last_server: String,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            show_in_menu_bar: true,
            show_in_dock: true,
            microphone: None,
            hifi: false,
            cache_days: Some(diary_sync::rules::CACHE_WINDOW_DAYS),
            hotkey: None,
            last_server: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, TS, Default)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppState {
    pub account: Option<Account>,
    /// Set when the server signed this computer out; cleared at sign-in.
    pub signed_out_by_server: bool,
    pub recording: Option<Recording>,
    /// A start is under way: the microphone is being opened. Said at once, so a press is
    /// answered before the recording begins.
    pub starting: bool,
    pub hint: Hint,
    pub failure: Option<Failed>,
    /// The saved global hotkey is held by another app: it records nothing until it is taken.
    pub hotkey_held: bool,
    pub syncing: bool,
    pub sync_failed: bool,
    /// The server no longer accepts this version of the app.
    pub outdated: bool,
    /// The server is older than this app works with: nothing syncs until it is updated.
    pub server_too_old: bool,
    pub reach: Reach,
    /// When the app will next try by itself, while the server cannot be reached.
    pub retry_at_ms: Option<f64>,
    pub server: Option<ServerInfo>,
    pub history: Vec<SyncRun>,
    pub server_storage: ServerStorage,
    pub problem: Option<Problem>,
    pub update: Option<Update>,
    /// Where the update is published, while there is one.
    pub update_page: Option<String>,
    pub cache: CacheStatus,
    pub prefs: Prefs,
    pub permission: Option<Permission>,
    pub platform: String,
    pub version: String,
    /// An account's settings before the server has said otherwise (the same everywhere).
    pub default_settings: diary_sync::UserSettings,
    /// The oldest server this app works with.
    pub min_server_version: String,
    /// The project's home: the source code, the issues, every release.
    pub repo_url: String,
}
