//! The core without a window: what it does with what is on disk, and what it says.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use diary_api::{Limits, Session};
use diary_sync::rules::CaptureMarker;

use super::files::Files;
use super::state::{AppState, Failed, Failure, Hint};
use super::{Core, Events, lock};

struct Harness {
    core: Arc<Core>,
    states: Arc<Mutex<Vec<AppState>>>,
}

fn session() -> Session {
    Session {
        server_url: "http://127.0.0.1:9".into(),
        instance_id: "server".into(),
        token: "token".into(),
        user_id: "user".into(),
        username: "admin".into(),
        display_name: "Alex".into(),
        is_admin: true,
        must_change_password: false,
        limits: Limits {
            max_upload_mb: 500,
            max_recording_seconds: 28_800,
            title_max_length: 200,
            note_max_length: 10_000,
            tag_max_length: 40,
            tags_per_entry: 20,
        },
    }
}

fn temp_dir() -> PathBuf {
    std::env::temp_dir().join(format!("core-{}", super::util::new_id()))
}

fn harness(signed_in: bool) -> Harness {
    let dir = temp_dir();
    if signed_in {
        std::fs::create_dir_all(&dir).unwrap();
        diary_api::save_session(&dir, Some(&session())).unwrap();
    }
    harness_on(dir)
}

/// The core on a folder as it stands, as at a launch.
fn harness_on(dir: PathBuf) -> Harness {
    let files = Files::new(dir).unwrap();
    let states = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&states);
    let core = Core::new(
        files,
        Events {
            state: Box::new(move |s| seen.lock().unwrap().push(s.clone())),
            changed: Box::new(|| {}),
            level: Box::new(|_| {}),
            fetched: Box::new(|_| {}),
            inspect: Box::new(|_| {}),
        },
    );
    Harness { core, states }
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.core.files.dir);
    }
}

#[test]
fn recording_with_nobody_signed_in_says_so() {
    let h = harness(false);
    h.core.start_recording();
    assert_eq!(h.core.state().hint, Hint::SignInFirst);
    assert!(h.core.state().recording.is_none());
    assert!(
        h.states
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.hint == Hint::SignInFirst)
    );
}

#[test]
fn the_app_is_never_hidden_from_both_the_menu_bar_and_the_dock() {
    let h = harness(false);
    h.core.set_prefs(|p| p.show_in_dock = false);
    h.core.set_prefs(|p| p.show_in_menu_bar = false);
    let prefs = h.core.state().prefs;
    assert!(prefs.show_in_menu_bar || prefs.show_in_dock);
    // Kept across launches.
    let again: super::state::Prefs =
        serde_json::from_slice(&std::fs::read(h.core.files.dir.join("prefs.json")).unwrap())
            .unwrap();
    assert_eq!(again, prefs);
}

#[test]
fn a_recording_left_by_a_crash_becomes_this_accounts_entry() {
    let h = harness(true);
    let mine = CaptureMarker {
        entry_id: super::util::new_id(),
        started_at: "2026-11-27T10:00:00.000Z".into(),
        time_zone: "Europe/Bratislava".into(),
        owner: session().database_key(),
    };
    let theirs = CaptureMarker {
        entry_id: super::util::new_id(),
        owner: "server_someone-else".into(),
        ..mine.clone()
    };
    for marker in [&mine, &theirs] {
        h.core.files.add_marker(marker).unwrap();
        std::fs::write(h.core.files.capture(&marker.entry_id), [0xFF_u8; 4096]).unwrap();
    }
    h.core.open_diary();

    let data = h.core.diary_data().unwrap();
    assert_eq!(
        data.entries.len(),
        1,
        "only this account's recording is adopted"
    );
    assert_eq!(data.entries[0].id, mine.entry_id);
    assert_eq!(data.audio.len(), 1);
    assert_eq!(data.entries[0].pinned_tz, "Europe/Bratislava");
    // Another account's recording waits, file and marker, for that account.
    assert!(h.core.files.capture(&theirs.entry_id).exists());
    assert_eq!(h.core.files.markers(), vec![theirs]);
}

/// Preferences an older version wrote know nothing of the quality: they are kept, in voice.
#[test]
fn preferences_from_before_hifi_are_kept() {
    let old = r#"{"showInMenuBar":false,"showInDock":true,"microphone":null,"cacheDays":7,"hotkey":"Alt+Space","lastServer":"http://127.0.0.1:9"}"#;
    let prefs: super::state::Prefs = serde_json::from_str(old).unwrap();
    assert!(!prefs.hifi);
    assert_eq!(prefs.cache_days, Some(7));
    assert_eq!(prefs.hotkey.as_deref(), Some("Alt+Space"));
}

/// The app died after the entry was saved and before its audio was: the marker is gone, and the
/// file is bigger than 64 kbps would make it.
#[test]
fn an_entry_left_without_its_audio_gets_it_with_the_length_of_the_recording() {
    let h = harness(true);
    h.core.open_diary();
    let id = super::util::new_id();
    h.core
        .engine
        .apply(diary_sync::LocalAction::CreateEntry(diary_sync::NewEntry {
            id: id.clone(),
            pinned_at: "2026-11-27T09:00:00.000Z".into(),
            pinned_tz: "Europe/Bratislava".into(),
            recorded_at: "2026-11-27T10:00:00.000Z".into(),
            recorded_tz: "Europe/Bratislava".into(),
            title: None,
            note: None,
            tags: None,
        }))
        .unwrap();
    let path = h.core.files.capture(&id);
    std::fs::write(&path, vec![0xFF_u8; 240_000]).unwrap();
    let start = diary_sync::rules::instant_ms("2026-11-27T10:00:00.000Z").unwrap();
    let end = std::time::UNIX_EPOCH + std::time::Duration::from_millis(start as u64 + 10_000);
    std::fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(end)
        .unwrap();

    h.core.recover();

    let data = h.core.diary_data().unwrap();
    assert_eq!(data.audio.len(), 1);
    assert_eq!(data.audio[0].duration_ms, 10_000);
}

/// The session file exactly as version 0.1.4 wrote it, with the names it used then.
const SESSION_OF_0_1_4: &str = r#"{"serverURL":"http://127.0.0.1:9","instanceID":"server","token":"old-token","userID":"user","username":"admin","displayName":"Alex","isAdmin":true,"mustChangePassword":false,"limits":{"maxUploadMb":500,"maxRecordingSeconds":28800,"titleMaxLength":200,"noteMaxLength":10000,"tagMaxLength":40,"tagsPerEntry":20}}"#;

const UNSENT: &str = "0190a1b2-0000-7000-8000-000000000001";
const INTERRUPTED: &str = "0190a1b2-0000-7000-8000-000000000002";

/// This account's diary as 0.1.4 left it: the schema of its migrations at `user_version` 1,
/// an entry the server has never confirmed, its create (sent once, unanswered) and an edit
/// not yet sent, and the sync cursor.
fn write_diary_of_0_1_4(dir: &Path) {
    let db = rusqlite::Connection::open(dir.join("diary_server_user.sqlite")).unwrap();
    diary_sync::make_schema_of_0_1_4(&db).unwrap();
    db.execute_batch(&format!(
        r#"insert into entries (id, pinned_at, pinned_tz, recorded_at, recorded_tz, title, note,
             deleted_at, audio_status, version)
           values ('{UNSENT}', '2026-11-26T09:00:00.000Z', 'Europe/Bratislava',
             '2026-11-26T09:00:00.000Z', 'Europe/Bratislava', 'Walk', null, null,
             'awaiting_upload', 0);
         insert into outbox (mutation_id, op, entry_id, fields, sent)
           values ('m-create', 'put', '{UNSENT}',
             '{{"pinnedAt":"2026-11-26T09:00:00.000Z","pinnedTz":"Europe/Bratislava","recordedAt":"2026-11-26T09:00:00.000Z","recordedTz":"Europe/Bratislava"}}',
             1);
         insert into outbox (mutation_id, op, entry_id, fields, sent)
           values ('m-title', 'put', '{UNSENT}', '{{"title":"Walk"}}', 0);
         insert into kv (key, value) values ('cursor', '{{"since":12,"epoch":"e1"}}');"#
    ))
    .unwrap();
}

/// Every file of the folder, by name, with its bytes.
fn folder_bytes(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut all = Vec::new();
    let mut pending = vec![dir.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for item in std::fs::read_dir(folder).unwrap().map(Result::unwrap) {
            let path = item.path();
            if path.is_dir() {
                pending.push(path);
            } else {
                all.push((path.clone(), std::fs::read(&path).unwrap()));
            }
        }
    }
    all.sort();
    all
}

/// A session file in 0.1.4's format does not read, and the app asks to sign in once. Until
/// then nothing in the folder is touched; signing in again as the same account finds the
/// diary, its unsent changes and the interrupted recording as they were.
#[test]
fn a_folder_of_0_1_4_is_kept_whole_and_taken_up_at_the_next_sign_in() {
    let dir = temp_dir();
    {
        let files = Files::new(dir.clone()).unwrap();
        std::fs::write(dir.join("session.json"), SESSION_OF_0_1_4).unwrap();
        files
            .add_marker(&CaptureMarker {
                entry_id: INTERRUPTED.into(),
                started_at: "2026-11-27T10:00:00.000Z".into(),
                time_zone: "Europe/Bratislava".into(),
                owner: "server_user".into(),
            })
            .unwrap();
        std::fs::write(files.capture(INTERRUPTED), [0xFF_u8; 4096]).unwrap();
        write_diary_of_0_1_4(&dir);
    }
    let before = folder_bytes(&dir);

    let h = harness_on(dir.clone());
    assert!(
        h.core.state().account.is_none(),
        "the old session is not read"
    );
    assert!(h.core.diary_data().is_none());
    h.core.start_recording();
    assert_eq!(h.core.state().hint, Hint::SignInFirst);
    assert_eq!(folder_bytes(&dir), before, "nothing in the folder changed");

    // Signed in again as the same account on the same server, as `sign_in` does.
    diary_api::save_session(&dir, Some(&session())).unwrap();
    lock(&h.core.inner).session = Some(session());
    h.core.open_diary();

    let data = h.core.diary_data().unwrap();
    let ids: Vec<&str> = data.outbox.iter().map(|i| i.mutation_id.as_str()).collect();
    assert_eq!(
        &ids[..2],
        ["m-create", "m-title"],
        "the unsent changes wait, in order"
    );
    assert!(data.outbox[0].sent && !data.outbox[1].sent);
    assert!(data.outbox.iter().all(|i| i.parked.is_none()));
    let local = h.core.engine.snapshot().unwrap();
    assert_eq!(local.auth, diary_sync::Auth::SignedIn);
    assert_eq!(
        (local.cursor.since, local.cursor.epoch),
        (1, None),
        "all is read once more, for the order of tags given on other devices"
    );
    // The interrupted recording is this account's entry now, its audio waiting to upload.
    assert!(data.entries.iter().any(|e| e.id == UNSENT));
    assert!(data.entries.iter().any(|e| e.id == INTERRUPTED));
    assert!(data.outbox.iter().any(|i| i.entry_id == INTERRUPTED));
    assert!(
        data.audio
            .iter()
            .any(|a| a.entry_id == INTERRUPTED && a.state == diary_sync::AudioState::Pending)
    );
    assert!(h.core.files.capture(INTERRUPTED).exists());
    assert!(h.core.files.markers().is_empty());
}

#[test]
fn stopping_with_nothing_recording_does_nothing() {
    let h = harness(true);
    assert!(h.core.stop_recording(super::Ending::Save, false).is_none());
    assert_eq!(h.core.state().hint, Hint::None);
}

#[test]
fn each_failure_is_said_once_with_an_id_of_its_own() {
    let h = harness(true);
    let target = h.core.files.dir.join("saved.m4a");
    assert!(!h.core.save_audio("nothing", &target));
    assert!(!h.core.save_audio("nothing", &target));
    let said: Vec<Failed> = h
        .states
        .lock()
        .unwrap()
        .iter()
        .filter_map(|s| s.failure)
        .collect();
    let mut ids: Vec<u32> = said.iter().map(|f| f.id).collect();
    ids.dedup();
    assert_eq!(ids, [1, 2]);
    assert!(said.iter().all(|f| f.what == Failure::SaveAudio));
    // The display is the recorder's: it says nothing of it.
    assert_eq!(h.core.state().hint, Hint::None);
}

#[test]
fn a_hotkey_another_app_holds_is_kept_and_taken_once_it_is_free() {
    let h = harness(false);
    h.core.set_prefs(|p| p.hotkey = Some("Alt+Space".into()));
    h.core.take_hotkey(|_| false);
    let state = h.core.state();
    assert_eq!(state.prefs.hotkey.as_deref(), Some("Alt+Space"));
    assert!(state.hotkey_held);
    h.core.take_hotkey(|keys| keys == "Alt+Space");
    assert!(!h.core.state().hotkey_held);
    // No hotkey: nothing to hold.
    h.core.set_prefs(|p| p.hotkey = None);
    h.core.take_hotkey(|_| false);
    assert!(!h.core.state().hotkey_held);
}

#[test]
fn settings_that_cannot_be_written_hold_and_say_so() {
    let h = harness(false);
    // A folder where the file should be: it cannot be written.
    std::fs::create_dir_all(h.core.files.dir.join("prefs.json")).unwrap();
    h.core.set_prefs(|p| p.cache_days = None);
    let state = h.core.state();
    assert_eq!(state.prefs.cache_days, None);
    assert_eq!(state.failure.map(|f| f.what), Some(Failure::NotKept));
}

#[test]
fn a_cycles_request_is_not_sent_once_its_session_is_gone() {
    use diary_sync::SyncTransport;
    use std::io::{Read, Write};

    // A server that answers every request with 204.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut buffer = [0u8; 4096];
            let _ = stream.read(&mut buffer);
            let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n");
        }
    });
    let h = harness(false);
    let first = Session {
        server_url: url,
        ..session()
    };
    lock(&h.core.inner).session = Some(first.clone());
    let transport = super::SharedTransport {
        http: Arc::clone(&h.core.transport),
        core: Arc::downgrade(&h.core),
    };
    let request = diary_sync::SyncRequest {
        method: diary_api::Method::Get,
        path: "/api/v1/sync/changes".into(),
        query: Default::default(),
        headers: Default::default(),
        body: None,
        file: None,
    };
    // Between cycles nothing is sent.
    assert!(transport.send(&request).is_err());

    lock(&h.core.inner).cycle_token = Some(first.token.clone());
    h.core.transport.set_client(Some(first.client()));
    assert_eq!(transport.send(&request).map(|r| r.status), Ok(204));

    // Signed in as somebody else while the cycle runs.
    lock(&h.core.inner).session = Some(Session {
        token: "another".into(),
        user_id: "another".into(),
        ..first.clone()
    });
    assert!(transport.send(&request).is_err());
    // Signed out.
    lock(&h.core.inner).session = None;
    assert!(transport.send(&request).is_err());
}
