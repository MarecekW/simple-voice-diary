//! The diary's records as the engine and the app see them, and the changes a user can make.
//! The TypeScript twins are in packages/core/src/sync/vector.ts; their JSON forms are the same.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// Free-form JSON fields of an edit or an outbox item, by name.
pub type Fields = BTreeMap<String, Value>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AudioStatus {
    AwaitingUpload,
    Processing,
    Ready,
    Failed,
}

impl AudioStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::AwaitingUpload => "awaiting_upload",
            Self::Processing => "processing",
            Self::Ready => "ready",
            Self::Failed => "failed",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "awaiting_upload" => Self::AwaitingUpload,
            "processing" => Self::Processing,
            "ready" => Self::Ready,
            "failed" => Self::Failed,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Entry {
    pub id: String,
    /// ISO-8601 UTC with milliseconds, as are all instants here.
    pub pinned_at: String,
    pub pinned_tz: String,
    pub recorded_at: String,
    pub recorded_tz: String,
    pub title: Option<String>,
    pub note: Option<String>,
    /// Normalized tag names, in the order the user gave them.
    pub tags: Vec<String>,
    pub deleted_at: Option<String>,
    pub audio_status: AudioStatus,
    /// 0 = the server has never confirmed this entry.
    #[ts(type = "number")]
    pub version: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Tag {
    /// The normalized name: the tag's identity.
    pub name: String,
    pub display_name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum AudioState {
    Pending,
    Uploaded,
    /// The server refused this recording; the file is kept for good and never sent again.
    Conflict,
}

impl AudioState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Uploaded => "uploaded",
            Self::Conflict => "conflict",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "pending" => Self::Pending,
            "uploaded" => Self::Uploaded,
            "conflict" => Self::Conflict,
            _ => return None,
        })
    }
}

/// A recording made on this device and what the server has said about it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AudioFile {
    pub entry_id: String,
    pub sha256: String,
    #[ts(type = "number")]
    pub duration_ms: i64,
    pub state: AudioState,
}

/// The server's measurements of an entry's stored audio.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ServerAudio {
    #[ts(type = "number")]
    pub duration_ms: i64,
    pub loudness_lufs: Option<f64>,
    /// The stored copy's size, once the server has made it.
    #[ts(type = "number | null")]
    pub size_bytes: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Theme {
    System,
    Light,
    Dark,
}

/// The per-user settings a client acts on; the server holds and syncs them.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UserSettings {
    pub transition_sounds: bool,
    pub transition_sound_volume: f64,
    pub loudness_matching: bool,
    #[ts(type = "number")]
    pub playback_gap_ms: i64,
    pub theme: Theme,
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            transition_sounds: true,
            transition_sound_volume: 0.5,
            loudness_matching: true,
            playback_gap_ms: 1000,
            theme: Theme::System,
        }
    }
}

impl UserSettings {
    /// Reads what is there over the defaults. A value this version cannot read keeps its
    /// default, so a newer server cannot break an older app.
    pub fn from_json(value: &Value) -> Self {
        fn read<T: serde::de::DeserializeOwned>(value: &Value, key: &str, fallback: T) -> T {
            value
                .get(key)
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or(fallback)
        }
        let base = Self::default();
        Self {
            transition_sounds: read(value, "transitionSounds", base.transition_sounds),
            transition_sound_volume: read(
                value,
                "transitionSoundVolume",
                base.transition_sound_volume,
            ),
            loudness_matching: read(value, "loudnessMatching", base.loudness_matching),
            playback_gap_ms: read(value, "playbackGapMs", base.playback_gap_ms),
            theme: read(value, "theme", base.theme),
        }
    }
}

/// How far this device has read the server's change feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cursor {
    pub since: i64,
    /// None before the first pull. The server changes it when the feed starts again from zero.
    pub epoch: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Operation {
    Put,
    Delete,
    Restore,
}

impl Operation {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Put => "put",
            Self::Delete => "delete",
            Self::Restore => "restore",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "put" => Self::Put,
            "delete" => Self::Delete,
            "restore" => Self::Restore,
            _ => return None,
        })
    }
}

/// A local change waiting to be sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OutboxItem {
    pub mutation_id: String,
    pub op: Operation,
    pub entry_id: String,
    /// None when no field changes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "Record<string, unknown>")]
    pub fields: Option<Fields>,
    /// Tags to add, as the user typed them. None when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tags_add: Option<Vec<String>>,
    /// Normalized names of tags to remove. None when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tags_remove: Option<Vec<String>>,
    /// Normalized names of all the entry's tags in their order, when that is to change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tags_order: Option<Vec<String>>,
    /// True once sent at least once; the item is then never changed, only retried.
    pub sent: bool,
    /// True when the server refused the item as invalid; kept and reported, never retried by itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parked: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Auth {
    SignedIn,
    SignedOut,
    PasswordChangeRequired,
    Outdated,
}

impl Auth {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SignedIn => "signedIn",
            Self::SignedOut => "signedOut",
            Self::PasswordChangeRequired => "passwordChangeRequired",
            Self::Outdated => "outdated",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "signedIn" => Self::SignedIn,
            "signedOut" => Self::SignedOut,
            "passwordChangeRequired" => Self::PasswordChangeRequired,
            "outdated" => Self::Outdated,
            _ => return None,
        })
    }
}

/// Everything the engine holds for one user: what `snapshot()` returns.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalState {
    /// The user this state belongs to. An engine keeps one state per user.
    pub user: String,
    pub auth: Auth,
    pub cursor: Cursor,
    /// In id order.
    pub entries: Vec<Entry>,
    pub tags: Vec<Tag>,
    /// In the order the changes were made.
    pub outbox: Vec<OutboxItem>,
    pub audio: Vec<AudioFile>,
}

/// What a new entry starts with. The app chooses the id (a lower-case UUID).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEntry {
    pub id: String,
    pub pinned_at: String,
    pub pinned_tz: String,
    pub recorded_at: String,
    pub recorded_tz: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    /// As the user typed them.
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

/// A local change, given to `SyncEngine::apply`.
#[derive(Debug, Clone, PartialEq)]
pub enum LocalAction {
    CreateEntry(NewEntry),
    /// `fields` may hold `pinnedAt`, `pinnedTz`, `title` and `note` (a string, or null to
    /// clear); other keys are ignored. `tags_add` as typed; `tags_remove` in any form.
    /// `tags_order` puts those first and in its order; tags of the entry not named follow as
    /// they stood.
    EditEntry {
        id: String,
        fields: Fields,
        tags_add: Vec<String>,
        tags_remove: Vec<String>,
        tags_order: Option<Vec<String>>,
    },
    DeleteEntry {
        id: String,
    },
    RestoreEntry {
        id: String,
    },
    /// A capture file for the entry is complete on this device and can be uploaded.
    AudioRecorded {
        entry_id: String,
        sha256: String,
        duration_ms: i64,
    },
    /// Switches to this user's local state and marks it signed in.
    SignIn {
        user: String,
    },
    /// The user asks for what the server refused (parked changes, conflicts) to be sent again.
    ResendRefused,
}
