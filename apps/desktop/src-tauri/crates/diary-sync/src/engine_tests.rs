// What the vectors do not reach: the values kept beside the snapshot, the hooks, and the engine's
// rules about waiting.
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::Connection;
use serde_json::{Value, json};

use crate::SyncError;
use crate::engine::{EngineOptions, SyncEngine};
use crate::model::{Cursor, Fields, LocalAction, NewEntry, ServerAudio, Theme, UserSettings};
use crate::transport::{NetworkError, SyncRequest, SyncResponse, SyncTransport};

/// Answers one pull with these changes, and nothing else.
struct OnePage(Vec<Value>);

impl SyncTransport for OnePage {
    fn send(&self, request: &SyncRequest) -> Result<SyncResponse, NetworkError> {
        if request.line() != "GET /api/v1/sync/changes" {
            return Err(NetworkError);
        }
        Ok(SyncResponse {
            status: 200,
            body: Some(
                json!({ "epoch": "ep-1", "changes": self.0, "nextSince": 9, "hasMore": false }),
            ),
        })
    }
}

/// Holds every request until released, and says when one has arrived.
struct Gated {
    arrived: Mutex<Sender<()>>,
    released: Mutex<Receiver<()>>,
}

impl SyncTransport for Gated {
    fn send(&self, _: &SyncRequest) -> Result<SyncResponse, NetworkError> {
        self.arrived.lock().unwrap().send(()).unwrap();
        self.released.lock().unwrap().recv().unwrap();
        Ok(SyncResponse {
            status: 200,
            body: None,
        })
    }
}

#[derive(Default)]
struct Hooks {
    changes: AtomicUsize,
    purged: Mutex<Vec<String>>,
}

fn engine(transport: Box<dyn SyncTransport>, hooks: Arc<Hooks>) -> SyncEngine {
    let ids = Arc::new(AtomicUsize::new(0));
    let (on_change, on_purged) = (hooks.clone(), hooks);
    let engine = SyncEngine::new(EngineOptions {
        transport,
        open_store: Box::new(|_| Connection::open_in_memory()),
        next_mutation_id: Box::new(move || format!("m-{}", ids.fetch_add(1, Ordering::SeqCst) + 1)),
        now: Box::new(|| "2026-11-11T10:00:00.000Z".into()),
        on_entry_purged: Some(Box::new(move |id| {
            on_purged.purged.lock().unwrap().push(id.into())
        })),
        on_change: Some(Box::new(move || {
            on_change.changes.fetch_add(1, Ordering::SeqCst);
        })),
    });
    engine
        .apply(LocalAction::SignIn { user: "u1".into() })
        .unwrap();
    engine
}

fn upsert(id: &str, extra: Value) -> Value {
    let mut data = json!({
        "id": id, "pinnedAt": "2026-11-11T08:00:00.000Z", "pinnedTz": "Europe/Bratislava",
        "recordedAt": "2026-11-11T08:00:00.000Z", "recordedTz": "Europe/Bratislava", "title": null,
        "note": null, "tags": [], "deletedAt": null, "version": 3
    });
    data.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    json!({ "kind": "entry.upsert", "data": data })
}

fn new_entry(id: &str) -> LocalAction {
    LocalAction::CreateEntry(NewEntry {
        id: id.into(),
        pinned_at: "2026-11-11T08:00:00.000Z".into(),
        pinned_tz: "Europe/Bratislava".into(),
        recorded_at: "2026-11-11T08:00:00.000Z".into(),
        recorded_tz: "Europe/Bratislava".into(),
        title: None,
        note: None,
        tags: None,
    })
}

#[test]
fn gives_the_servers_length_and_loudness_for_entries_whose_audio_it_has_measured() {
    let changes = vec![
        upsert(
            "a",
            json!({ "audioStatus": "ready", "audioDurationMs": 61250, "audioLoudnessLufs": -19.4 }),
        ),
        upsert(
            "b",
            json!({ "audioStatus": "ready", "audioDurationMs": 4000 }),
        ),
        upsert("c", json!({ "audioStatus": "processing" })),
    ];
    let engine = engine(Box::new(OnePage(changes)), Arc::default());
    engine.pull().unwrap();
    let expected: BTreeMap<String, ServerAudio> = [
        (
            "a".to_string(),
            ServerAudio {
                duration_ms: 61_250,
                loudness_lufs: Some(-19.4),
                size_bytes: None,
            },
        ),
        (
            "b".to_string(),
            ServerAudio {
                duration_ms: 4_000,
                loudness_lufs: None,
                size_bytes: None,
            },
        ),
    ]
    .into();
    assert_eq!(engine.server_audio().unwrap(), expected);
    let ids: Vec<String> = engine
        .snapshot()
        .unwrap()
        .entries
        .into_iter()
        .map(|e| e.id)
        .collect();
    assert_eq!(ids, ["a", "b", "c"]);
}

#[test]
fn settings_are_none_before_the_first_pull_then_what_the_server_sent_over_the_defaults() {
    let change = json!({ "kind": "settings.upsert",
        "data": { "displayName": "M", "settings": { "transitionSounds": false, "theme": "dark" } } });
    let engine = engine(Box::new(OnePage(vec![change])), Arc::default());
    assert_eq!(engine.settings().unwrap(), None);
    engine.pull().unwrap();
    let expected = UserSettings {
        transition_sounds: false,
        theme: Theme::Dark,
        ..UserSettings::default()
    };
    assert_eq!(engine.settings().unwrap(), Some(expected));
}

#[test]
fn tells_when_an_entry_is_purged_and_when_local_data_changes() {
    let hooks = Arc::new(Hooks::default());
    let engine = engine(
        Box::new(OnePage(vec![json!({ "kind": "entry.delete", "id": "e1" })])),
        hooks.clone(),
    );
    engine.apply(new_entry("e1")).unwrap();
    let before = hooks.changes.load(Ordering::SeqCst);
    engine.pull().unwrap();
    assert_eq!(*hooks.purged.lock().unwrap(), ["e1"]);
    assert!(hooks.changes.load(Ordering::SeqCst) > before);
    assert!(engine.snapshot().unwrap().entries.is_empty());
}

fn gated() -> (Gated, Receiver<()>, Sender<()>) {
    let (arrive, arrived) = channel();
    let (release, released) = channel();
    (
        Gated {
            arrived: Mutex::new(arrive),
            released: Mutex::new(released),
        },
        arrived,
        release,
    )
}

#[test]
fn a_local_action_does_not_wait_for_a_request_in_flight_and_an_edit_made_meanwhile_is_a_new_item() {
    let (transport, arrived, release) = gated();
    let engine = Arc::new(engine(Box::new(transport), Arc::default()));
    engine.apply(new_entry("e1")).unwrap();
    let pushing = {
        let engine = engine.clone();
        std::thread::spawn(move || engine.push())
    };
    arrived.recv().unwrap();

    let mut fields = Fields::new();
    fields.insert("title".into(), "Walk".into());
    engine
        .apply(LocalAction::EditEntry {
            id: "e1".into(),
            fields,
            tags_add: vec![],
            tags_remove: vec![],
            tags_order: None,
        })
        .unwrap();
    let sent: Vec<bool> = engine
        .snapshot()
        .unwrap()
        .outbox
        .iter()
        .map(|i| i.sent)
        .collect();
    assert_eq!(sent, [true, false]);

    release.send(()).unwrap();
    pushing.join().unwrap().unwrap();
    let after = engine.snapshot().unwrap();
    let ids: Vec<&str> = after
        .outbox
        .iter()
        .map(|i| i.mutation_id.as_str())
        .collect();
    assert_eq!(ids, ["m-2"]);
    assert_eq!(after.entries[0].title.as_deref(), Some("Walk"));
}

#[test]
fn network_operations_do_not_overlap() {
    let (transport, arrived, release) = gated();
    let engine = Arc::new(engine(Box::new(transport), Arc::default()));
    engine.apply(new_entry("e1")).unwrap();
    let pushing = {
        let engine = engine.clone();
        std::thread::spawn(move || engine.push())
    };
    arrived.recv().unwrap();
    // Asked for while the push is in flight: it must not send before the push has its answer.
    let pulling = {
        let engine = engine.clone();
        std::thread::spawn(move || engine.pull())
    };
    assert!(arrived.recv_timeout(Duration::from_millis(100)).is_err());
    assert_eq!(
        engine.snapshot().unwrap().cursor,
        Cursor {
            since: 0,
            epoch: None
        }
    );

    release.send(()).unwrap();
    pushing.join().unwrap().unwrap();
    arrived.recv().unwrap();
    release.send(()).unwrap();
    // The gate's empty answer is no page of changes: that is the bug the engine fails for.
    assert!(matches!(
        pulling.join().unwrap(),
        Err(SyncError::Malformed(_))
    ));
}

#[test]
fn each_user_has_their_own_state() {
    let engine = engine(Box::new(OnePage(vec![])), Arc::default());
    engine.apply(new_entry("e1")).unwrap();
    engine
        .apply(LocalAction::SignIn { user: "u2".into() })
        .unwrap();
    let other = engine.snapshot().unwrap();
    assert_eq!(other.user, "u2");
    assert!(other.entries.is_empty() && other.outbox.is_empty());
    engine
        .apply(LocalAction::SignIn { user: "u1".into() })
        .unwrap();
    let ids: Vec<String> = engine
        .snapshot()
        .unwrap()
        .entries
        .into_iter()
        .map(|e| e.id)
        .collect();
    assert_eq!(ids, ["e1"]);
}

#[test]
fn a_database_on_disk_is_migrated_once_and_keeps_its_data() {
    let folder = std::env::temp_dir().join(format!("diary-sync-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let open = || {
        SyncEngine::new(EngineOptions {
            transport: Box::new(OnePage(vec![])),
            open_store: crate::engine::file_store(folder.clone()),
            next_mutation_id: Box::new(|| "m-1".into()),
            now: Box::new(|| "2026-11-11T10:00:00.000Z".into()),
            on_entry_purged: None,
            on_change: None,
        })
    };
    let first = open();
    first
        .apply(LocalAction::SignIn {
            user: "i1_u1".into(),
        })
        .unwrap();
    first.apply(new_entry("e1")).unwrap();
    drop(first);
    let again = open();
    again
        .apply(LocalAction::SignIn {
            user: "i1_u1".into(),
        })
        .unwrap();
    assert_eq!(again.snapshot().unwrap().entries.len(), 1);
    assert!(folder.join("diary_i1_u1.sqlite").exists());
    std::fs::remove_dir_all(folder).unwrap();
}

/// Holds the request until released, then answers with the entry saved at version 1.
struct GatedEntry(Gated);

impl SyncTransport for GatedEntry {
    fn send(&self, request: &SyncRequest) -> Result<SyncResponse, NetworkError> {
        self.0.send(request)?;
        Ok(SyncResponse {
            status: 200,
            body: Some(json!({
                "entry": upsert("e1", json!({ "version": 1, "audioStatus": "awaiting_upload" }))["data"]
            })),
        })
    }
}

/// Signing out and in as somebody else while a sync's request is out: the answer belongs to
/// the account that asked, and nothing of it reaches the one signed in now (the TypeScript
/// engine's `accounts.spec.ts`).
#[test]
fn a_switch_of_account_during_a_request_keeps_the_answer_with_the_account_that_asked() {
    let (arrived, arrivals) = channel();
    let (release, released) = channel();
    let engine = Arc::new(engine(
        Box::new(GatedEntry(Gated {
            arrived: Mutex::new(arrived),
            released: Mutex::new(released),
        })),
        Arc::new(Hooks::default()),
    ));
    let entry = NewEntry {
        id: "e1".into(),
        pinned_at: "2026-11-10T08:00:00.000Z".into(),
        pinned_tz: "UTC".into(),
        recorded_at: "2026-11-10T08:00:00.000Z".into(),
        recorded_tz: "UTC".into(),
        title: None,
        note: None,
        tags: None,
    };
    engine.apply(LocalAction::CreateEntry(entry)).unwrap();
    let pushing = {
        let engine = Arc::clone(&engine);
        std::thread::spawn(move || engine.push())
    };
    arrivals.recv_timeout(Duration::from_secs(5)).unwrap();
    engine
        .apply(LocalAction::SignIn { user: "u2".into() })
        .unwrap();
    release.send(()).unwrap();
    pushing.join().unwrap().unwrap();

    // One request only: the cycle stopped when the account changed.
    assert!(arrivals.try_recv().is_err());
    let second = engine.snapshot().unwrap();
    assert!(second.entries.is_empty() && second.outbox.is_empty());
    engine
        .apply(LocalAction::SignIn { user: "u1".into() })
        .unwrap();
    let first = engine.snapshot().unwrap();
    assert_eq!(first.entries.len(), 1);
    assert_eq!(first.entries[0].version, 0, "the answer was not applied");
}
