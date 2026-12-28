// The rules against the cases every client passes, in the repository's spec/ folder.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;

use serde::Deserialize;
use serde_json::Value;

use crate::model::{AudioFile, AudioState, AudioStatus, Entry, UserSettings};
use crate::rules::*;

pub(crate) fn spec_file(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../../spec")
        .join(name)
}

fn read<T: serde::de::DeserializeOwned>(name: &str) -> T {
    let text = std::fs::read_to_string(spec_file(name)).expect("the spec file is readable");
    serde_json::from_str(&text).expect("the spec file has the expected shape")
}

#[test]
fn tag_names_follow_the_shared_cases() {
    #[derive(Deserialize)]
    struct Case {
        input: String,
        normalized: String,
        display: String,
    }
    #[derive(Deserialize)]
    struct Cases {
        cases: Vec<Case>,
        invalid: Vec<String>,
    }
    let file: Cases = read("rules/tag-names.json");
    assert!(!file.cases.is_empty());
    for case in &file.cases {
        assert_eq!(
            normalize_tag_name(&case.input),
            case.normalized,
            "{:?}",
            case.input
        );
        assert_eq!(
            tag_display_name(&case.input),
            case.display,
            "{:?}",
            case.input
        );
    }
    for input in &file.invalid {
        assert!(normalize_tag_name(input).is_empty(), "{input:?}");
    }
}

#[test]
fn retry_waits_follow_the_shared_cases() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        failures: u32,
        wait_ms: u64,
    }
    #[derive(Deserialize)]
    struct Cases {
        cases: Vec<Case>,
    }
    let file: Cases = read("rules/backoff.json");
    assert!(!file.cases.is_empty());
    for case in &file.cases {
        assert_eq!(
            retry_wait_ms(case.failures),
            case.wait_ms,
            "after {}",
            case.failures
        );
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CaseEntry {
    id: String,
    pinned_at: String,
    audio_status: Option<AudioStatus>,
    deleted_at: Option<String>,
}

impl CaseEntry {
    fn entry(&self) -> Entry {
        Entry {
            id: self.id.clone(),
            pinned_at: self.pinned_at.clone(),
            pinned_tz: "UTC".into(),
            recorded_at: self.pinned_at.clone(),
            recorded_tz: "UTC".into(),
            title: None,
            note: None,
            tags: Vec::new(),
            deleted_at: self.deleted_at.clone(),
            audio_status: self.audio_status.unwrap_or(AudioStatus::Ready),
            version: 2,
        }
    }
}

#[test]
fn cache_plans_follow_the_shared_cases() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Audio {
        entry_id: String,
        state: AudioState,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Expected {
        download: Option<Vec<String>>,
        drop_cached: Option<Vec<String>>,
        drop_capture: Option<Vec<String>>,
    }
    #[derive(Deserialize)]
    struct Plan {
        name: String,
        entries: Vec<CaseEntry>,
        #[serde(default)]
        audio: Vec<Audio>,
        #[serde(default)]
        cached: HashMap<String, String>,
        #[serde(default)]
        captures: HashSet<String>,
        expected: Expected,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Bytes {
        name: String,
        entries: Vec<CaseEntry>,
        sizes: BTreeMap<String, i64>,
        window_days: Option<u32>,
        bytes: i64,
    }
    let raw: Value = read("rules/cache-plan.json");
    let now = instant_ms(raw["now"].as_str().unwrap()).unwrap();
    let plans = raw["plans"].as_array().unwrap();
    assert!(!plans.is_empty());
    for case in plans {
        let plan: Plan = serde_json::from_value(case.clone()).unwrap();
        let window_days = match case.get("windowDays") {
            None => Some(CACHE_WINDOW_DAYS),
            Some(Value::Null) => None,
            Some(days) => Some(days.as_u64().unwrap() as u32),
        };
        let entries: Vec<Entry> = plan.entries.iter().map(CaseEntry::entry).collect();
        let audio: Vec<AudioFile> = plan
            .audio
            .iter()
            .map(|a| AudioFile {
                entry_id: a.entry_id.clone(),
                sha256: "x".into(),
                duration_ms: 1000,
                state: a.state,
            })
            .collect();
        let cached: HashMap<String, i64> = plan
            .cached
            .iter()
            .map(|(id, at)| (id.clone(), instant_ms(at).unwrap()))
            .collect();
        let result = plan_cache(&CacheInput {
            entries: &entries,
            audio: &audio,
            cached: &cached,
            captures: &plan.captures,
            now_ms: now,
            window_days,
        });
        if let Some(download) = &plan.expected.download {
            assert_eq!(&result.download, download, "{}", plan.name);
        }
        if let Some(dropped) = &plan.expected.drop_cached {
            assert_eq!(&result.drop_cached, dropped, "{}", plan.name);
        }
        if let Some(dropped) = &plan.expected.drop_capture {
            assert_eq!(&result.drop_capture, dropped, "{}", plan.name);
        }
    }
    let sizes: Vec<Bytes> = serde_json::from_value(raw["windowBytes"].clone()).unwrap();
    assert!(!sizes.is_empty());
    for case in sizes {
        let entries: Vec<Entry> = case.entries.iter().map(CaseEntry::entry).collect();
        assert_eq!(
            window_bytes(&entries, &case.sizes, now, case.window_days),
            case.bytes,
            "{}",
            case.name
        );
    }
}

#[test]
fn recovery_plans_follow_the_shared_cases() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        name: String,
        #[serde(default)]
        files: Vec<CaptureFileInfo>,
        #[serde(default)]
        markers: Vec<CaptureMarker>,
        #[serde(default)]
        entries: HashMap<String, String>,
        #[serde(default)]
        audio_ids: HashSet<String>,
        #[serde(default)]
        busy: HashSet<String>,
        expected: Vec<RecoveryStep>,
    }
    #[derive(Deserialize)]
    struct Cases {
        owner: String,
        cases: Vec<Case>,
    }
    let file: Cases = read("rules/recovery.json");
    assert!(!file.cases.is_empty());
    for case in &file.cases {
        let plan = plan_recovery(&RecoveryInput {
            files: &case.files,
            markers: &case.markers,
            owner: &file.owner,
            entries: &case.entries,
            audio_ids: &case.audio_ids,
            busy: &case.busy,
        });
        assert_eq!(plan, case.expected, "{}", case.name);
    }
}

#[test]
fn instants_read_with_and_without_milliseconds() {
    assert_eq!(instant_ms("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(instant_ms("1970-01-01T00:00:01Z"), Some(1000));
    assert_eq!(
        instant_ms("2026-11-11T12:00:00.000Z"),
        Some(1_794_398_400_000)
    );
    assert_eq!(
        instant_ms("2024-02-29T23:59:59.999Z"),
        Some(1_709_251_199_999)
    );
    assert_eq!(instant_ms("2026-11-11 12:00:00Z"), None);
    assert_eq!(instant_ms("2026-11-11T12:00:00+01:00"), None);
    assert_eq!(instant_ms("garbage"), None);
}

#[test]
fn settings_read_what_is_there_over_the_defaults() {
    let read = UserSettings::from_json(&serde_json::json!({
        "transitionSounds": false, "theme": "dark", "later": 1
    }));
    assert!(!read.transition_sounds);
    assert_eq!(read.theme, crate::model::Theme::Dark);
    assert_eq!(read.playback_gap_ms, 1000);
    let unknown =
        UserSettings::from_json(&serde_json::json!({ "theme": "sepia", "playbackGapMs": 250 }));
    assert_eq!(unknown.theme, crate::model::Theme::System);
    assert_eq!(unknown.playback_gap_ms, 250);
}
