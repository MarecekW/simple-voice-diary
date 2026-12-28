//! The rules the engine and the app's background work follow, the same in every client: each
//! is tested against the cases in the repository's spec/ folder.
use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::model::{AudioFile, AudioState, AudioStatus, Entry};

/// Whitespace as the server and the phone see it (JavaScript's `\s` and `trim`): Unicode
/// White_Space except U+0085, plus U+FEFF. Rust's own notion differs on exactly those two.
fn is_tag_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{FEFF}'
}

/// Display form of a tag as typed: NFC, trimmed, inner whitespace collapsed.
pub fn tag_display_name(raw: &str) -> String {
    let composed: String = raw.nfc().collect();
    composed
        .split(is_tag_space)
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// A tag's identity: the display form in Unicode lower case. Diacritics are kept.
pub fn normalize_tag_name(raw: &str) -> String {
    tag_display_name(raw).to_lowercase()
}

// Waiting for an unreachable server

/// The waits, in order: quick at first, in case it was a blip, then patient.
pub const RETRY_WAITS_MS: [u64; 5] = [15_000, 30_000, 60_000, 120_000, 300_000];

/// After this many tries in a row nothing has changed that a try would notice: the app waits
/// half an hour between tries. Any change (another network, waking, Sync now) tries at once.
pub const PATIENT_AFTER: u32 = 12;

/// The wait after this many failed tries in a row (1 = the first failure).
pub fn retry_wait_ms(failures: u32) -> u64 {
    if failures == 0 {
        return 0;
    }
    if failures > PATIENT_AFTER {
        return 30 * 60_000;
    }
    let index = (failures as usize).min(RETRY_WAITS_MS.len()) - 1;
    RETRY_WAITS_MS[index]
}

// Instants

/// Milliseconds since 1970 of an ISO-8601 UTC instant (`2026-11-11T12:00:00.000Z`, with or
/// without milliseconds); None for anything else. Every instant the diary stores has this form.
pub fn instant_ms(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    let number = |range: std::ops::Range<usize>| -> Option<i64> {
        let part = text.get(range)?;
        if part.bytes().all(|b| b.is_ascii_digit()) {
            part.parse().ok()
        } else {
            None
        }
    };
    if bytes.len() < 20 || bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' {
        return None;
    }
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    let millis = match &bytes[19..] {
        b"Z" => 0,
        [b'.', a, b, c, b'Z'] if [a, b, c].iter().all(|d| d.is_ascii_digit()) => number(20..23)?,
        _ => return None,
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 {
        return None;
    }
    // Days from the civil date (Howard Hinnant's algorithm).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let year_of_era = y - era * 400;
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146_097 + day_of_era - 719_468;
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis)
}

// Which audio a device keeps

/// Days of stored copies a device keeps unless set otherwise.
pub const CACHE_WINDOW_DAYS: u32 = 60;
/// What a device can be set to keep: days, or None for everything.
pub const CACHE_CHOICES: [Option<u32>; 4] = [Some(30), Some(60), Some(365), None];
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

pub struct CacheInput<'a> {
    pub entries: &'a [Entry],
    pub audio: &'a [AudioFile],
    /// Entry ids with a cached stored copy, and when each was last fetched or played (ms).
    pub cached: &'a HashMap<String, i64>,
    /// Entry ids with a capture file on this device.
    pub captures: &'a HashSet<String>,
    pub now_ms: i64,
    /// Days to keep, or None for every entry.
    pub window_days: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct CachePlan {
    /// Stored copies to fetch, newest entry first.
    pub download: Vec<String>,
    /// Cached copies to remove: the entry is gone, or old and not played lately. In id order.
    pub drop_cached: Vec<String>,
    /// Capture files to remove: the server has the recording, its stored copy is ready, and
    /// the entry is outside the window. Never one the server has not confirmed, and never a
    /// conflict file. In id order.
    pub drop_capture: Vec<String>,
}

pub fn plan_cache(input: &CacheInput) -> CachePlan {
    let in_window = |at: Option<i64>| match input.window_days {
        None => true,
        Some(days) => at.is_some_and(|at| input.now_ms - at <= i64::from(days) * DAY_MS),
    };
    let pinned_in_window = |entry: &Entry| in_window(instant_ms(&entry.pinned_at));
    let by_id: HashMap<&str, &Entry> = input.entries.iter().map(|e| (e.id.as_str(), e)).collect();
    let audio_of: HashMap<&str, &AudioFile> = input
        .audio
        .iter()
        .map(|a| (a.entry_id.as_str(), a))
        .collect();

    let mut fetch: Vec<&Entry> = input
        .entries
        .iter()
        .filter(|e| {
            e.deleted_at.is_none()
                && e.audio_status == AudioStatus::Ready
                && !input.cached.contains_key(&e.id)
                && pinned_in_window(e)
        })
        .collect();
    fetch.sort_by(|a, b| b.pinned_at.cmp(&a.pinned_at));

    let mut drop_cached: Vec<String> = input
        .cached
        .iter()
        .filter(|(id, used)| match by_id.get(id.as_str()) {
            None => true,
            Some(entry) => !pinned_in_window(entry) && !in_window(Some(**used)),
        })
        .map(|(id, _)| id.clone())
        .collect();
    drop_cached.sort();

    let mut drop_capture: Vec<String> = input
        .captures
        .iter()
        .filter(|id| {
            // A capture with no entry or no audio record is recovery's business, not ours.
            let (Some(entry), Some(audio)) = (by_id.get(id.as_str()), audio_of.get(id.as_str()))
            else {
                return false;
            };
            audio.state == AudioState::Uploaded
                && entry.audio_status == AudioStatus::Ready
                && !pinned_in_window(entry)
        })
        .cloned()
        .collect();
    drop_capture.sort();

    CachePlan {
        download: fetch.into_iter().map(|e| e.id.clone()).collect(),
        drop_cached,
        drop_capture,
    }
}

/// How much space keeping a window takes: the server's sizes of the stored copies of the
/// entries it covers.
pub fn window_bytes(
    entries: &[Entry],
    sizes: &BTreeMap<String, i64>,
    now_ms: i64,
    window_days: Option<u32>,
) -> i64 {
    entries
        .iter()
        .filter(|e| e.deleted_at.is_none() && e.audio_status == AudioStatus::Ready)
        .filter(|e| match window_days {
            None => true,
            Some(days) => {
                instant_ms(&e.pinned_at).is_none_or(|at| now_ms - at <= i64::from(days) * DAY_MS)
            }
        })
        .map(|e| sizes.get(&e.id).copied().unwrap_or(0))
        .sum()
}

// Recovery at launch

/// Written before a recording starts and removed once its entry exists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMarker {
    pub entry_id: String,
    pub started_at: String,
    pub time_zone: String,
    /// The account (local database) the recording belongs to.
    pub owner: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureFileInfo {
    pub entry_id: String,
    /// In bytes.
    pub size: u64,
    /// When the file was last written, ms since the epoch, if the file system says.
    pub modified_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RecoveryStep {
    /// An empty file a prepared recorder left: nothing was captured.
    RemoveEmpty { entry_id: String },
    /// A recording with no entry yet: make the entry and its audio record.
    Adopt {
        marker: CaptureMarker,
        estimated_ms: i64,
    },
    /// An entry whose audio record was not written before the interruption.
    FinishAudio { entry_id: String, estimated_ms: i64 },
    /// A marker with nothing left to do for it.
    ForgetMarker { entry_id: String },
}

pub struct RecoveryInput<'a> {
    pub files: &'a [CaptureFileInfo],
    pub markers: &'a [CaptureMarker],
    /// The account that is signed in.
    pub owner: &'a str,
    /// When each of this account's entries was recorded, by its id.
    pub entries: &'a HashMap<String, String>,
    /// Ids of this account's entries that have an audio record.
    pub audio_ids: &'a HashSet<String>,
    /// Files in use right now: a recorder being prepared, prepared, or recording.
    pub busy: &'a HashSet<String>,
}

/// The longest recording a server takes: it refuses one said to be much longer.
const LONGEST_MS: i64 = 8 * 60 * 60 * 1000;

/// How long a recording is, from its start to its file's last write. Only an estimate; the
/// server measures the real length. The size says less, since the bit rate depends on the
/// quality, the encoder and the sound: it is asked, as 64 kbps (eight bytes a millisecond),
/// only when the times make no sense (a clock that was changed).
fn estimate_ms(file: &CaptureFileInfo, started_at: &str) -> i64 {
    let by_time = file
        .modified_at
        .zip(instant_ms(started_at))
        .map(|(end, start)| end - start)
        .filter(|ms| (1..=LONGEST_MS).contains(ms));
    by_time.unwrap_or_else(|| ((file.size as f64 / 8.0).round() as i64).min(LONGEST_MS))
}

pub fn plan_recovery(input: &RecoveryInput) -> Vec<RecoveryStep> {
    let mut steps = Vec::new();
    let marker_of: HashMap<&str, &CaptureMarker> = input
        .markers
        .iter()
        .map(|m| (m.entry_id.as_str(), m))
        .collect();
    let present: HashSet<&str> = input.files.iter().map(|f| f.entry_id.as_str()).collect();

    for file in input
        .files
        .iter()
        .filter(|f| !input.busy.contains(&f.entry_id))
    {
        let marker = marker_of.get(file.entry_id.as_str());
        if file.size == 0 {
            steps.push(RecoveryStep::RemoveEmpty {
                entry_id: file.entry_id.clone(),
            });
            if marker.is_some() {
                steps.push(RecoveryStep::ForgetMarker {
                    entry_id: file.entry_id.clone(),
                });
            }
        } else if let Some(recorded_at) = input.entries.get(&file.entry_id) {
            if !input.audio_ids.contains(&file.entry_id) {
                steps.push(RecoveryStep::FinishAudio {
                    entry_id: file.entry_id.clone(),
                    estimated_ms: estimate_ms(file, recorded_at),
                });
            }
            if marker.is_some() {
                steps.push(RecoveryStep::ForgetMarker {
                    entry_id: file.entry_id.clone(),
                });
            }
        } else if let Some(marker) = marker.filter(|m| m.owner == input.owner) {
            // Taken in only when its marker says it is this account's. A file with no marker,
            // or another account's, is left as it is: most likely a recording another account
            // on this computer has not uploaded yet.
            steps.push(RecoveryStep::Adopt {
                marker: (*marker).clone(),
                estimated_ms: estimate_ms(file, &marker.started_at),
            });
        }
    }

    // A marker of this account whose file is gone has nothing left to recover.
    for marker in input
        .markers
        .iter()
        .filter(|m| m.owner == input.owner && !input.busy.contains(&m.entry_id))
    {
        if !present.contains(marker.entry_id.as_str()) {
            steps.push(RecoveryStep::ForgetMarker {
                entry_id: marker.entry_id.clone(),
            });
        }
    }
    steps
}
