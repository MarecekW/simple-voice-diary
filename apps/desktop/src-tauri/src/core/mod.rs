//! Everything the app knows and does that must not depend on a window: the session, the
//! recording and its rules, sync and its schedule, the stored copies kept here. The web
//! views show [`AppState`] and call in through commands; nothing here waits for them.
//!
//! The engine and the network block, so every operation runs on a thread of its own (the
//! commands use `spawn_blocking`); no lock is held across a call to the engine, the network
//! or the recorder.

mod account;
pub mod files;
mod recording;
pub mod state;
mod sync;
pub mod util;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Instant;

use diary_api::Session;
use diary_audio::Recorder;
use diary_sync::rules::CaptureMarker;
use diary_sync::{EngineOptions, HttpTransport, SyncEngine, SyncTransport};

pub use account::{Answer, Edit, ServerFound};
use files::Files;
pub use recording::Ending;
pub use sync::AudioSource;

use state::{AppState, Failed, Failure, Hint, Prefs};

type Hook<T> = Box<dyn Fn(T) + Send + Sync>;

/// How the core tells the windows that something changed.
pub struct Events {
    /// The whole state, after any change to it.
    pub state: Box<dyn Fn(&AppState) + Send + Sync>,
    /// The diary's records changed: read them again.
    pub changed: Box<dyn Fn() + Send + Sync>,
    /// The microphone's level, 0 to 1, twenty times a second while recording.
    pub level: Box<dyn Fn(f32) + Send + Sync>,
    /// How much of an entry's stored copy has arrived, 0 to 1.
    pub fetched: Hook<(String, f64)>,
    /// An entry to open in the diary window's inspector: one just saved to be named.
    pub inspect: Hook<String>,
}

/// The diary's records, read again whenever the core says `changed`.
#[derive(serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DiaryData {
    pub entries: Vec<diary_sync::Entry>,
    pub tags: Vec<diary_sync::Tag>,
    pub audio: Vec<diary_sync::AudioFile>,
    pub outbox: Vec<diary_sync::OutboxItem>,
    pub server_audio: std::collections::BTreeMap<String, diary_sync::ServerAudio>,
    /// The account's settings as last pulled (the defaults before the first pull).
    pub settings: diary_sync::UserSettings,
}

/// Bookkeeping the windows never see.
#[derive(Default)]
struct Inner {
    session: Option<Session>,
    /// The token of the session the running sync cycle sends as, or None between cycles.
    cycle_token: Option<String>,
    /// The recording that runs: its marker, and when it began by the monotonic clock.
    recording: Option<(CaptureMarker, Instant)>,
    /// A start is under way (the microphone opening): another start or a stop waits for it
    /// to finish, so two presses can never open two recordings.
    starting: bool,
    hotkey_down_at: Option<Instant>,
    /// The server signed this computer out while a recording ran: the sign-out waits for it.
    sign_out_waits: bool,
    /// What the server said about this account was read once in this run.
    me_asked: bool,
    failures: u32,
    online: bool,
    tending: bool,
    next_run_id: u32,
}

pub struct Core {
    files: Files,
    engine: SyncEngine,
    transport: Arc<HttpTransport>,
    recorder: Recorder,
    events: Events,
    state: Mutex<AppState>,
    inner: Mutex<Inner>,
    /// Asks the sync thread for a cycle; `true` is one somebody asked for (it does not wait).
    sync_asks: Mutex<Option<Sender<bool>>>,
    /// Bumped by each hint, so that only the latest one's timer clears it.
    hint_seq: AtomicU64,
    awake: Mutex<Option<keepawake::KeepAwake>>,
}

/// Lets the engine hold the transport while the core sets its client for each cycle.
struct SharedTransport {
    http: Arc<HttpTransport>,
    core: Weak<Core>,
}

impl SyncTransport for SharedTransport {
    fn send(
        &self,
        request: &diary_sync::SyncRequest,
    ) -> Result<diary_sync::SyncResponse, diary_sync::NetworkError> {
        // Sent only while the cycle's session is still the one signed in: after a sign-out, or
        // a sign-in as somebody else meanwhile, the first account's change is not sent at all.
        // The lock is let go before the request goes out.
        let current = self.core.upgrade().is_some_and(|core| {
            let inner = lock(&core.inner);
            inner.cycle_token.is_some()
                && inner.cycle_token.as_deref() == inner.session.as_ref().map(|s| s.token.as_str())
        });
        if !current {
            return Err(diary_sync::NetworkError);
        }
        self.http.send(request)
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Core {
    pub fn new(files: Files, events: Events) -> Arc<Self> {
        let transport = Arc::new(HttpTransport::new(files.captures.clone()));
        let session = diary_api::load_session(&files.dir);
        let prefs = std::fs::read(files.dir.join("prefs.json"))
            .ok()
            .and_then(|data| serde_json::from_slice::<Prefs>(&data).ok())
            .unwrap_or_default();
        Arc::new_cyclic(|weak: &Weak<Core>| {
            let on_change = weak.clone();
            let on_purge = weak.clone();
            let engine = SyncEngine::new(EngineOptions {
                transport: Box::new(SharedTransport {
                    http: Arc::clone(&transport),
                    core: weak.clone(),
                }),
                open_store: diary_sync::file_store(files.dir.clone()),
                next_mutation_id: Box::new(util::new_id),
                now: Box::new(util::iso_now),
                on_entry_purged: Some(Box::new(move |entry_id| {
                    // Purged on the server: nothing of it stays here, the cached copy included.
                    if let Some(core) = on_purge.upgrade() {
                        let _ = std::fs::remove_file(core.files.capture(entry_id));
                        let _ = std::fs::remove_file(core.files.cached(entry_id));
                    }
                })),
                on_change: Some(Box::new(move || {
                    if let Some(core) = on_change.upgrade() {
                        (core.events.changed)();
                    }
                })),
            });
            let recorder = Recorder::new();
            recorder.use_microphone(prefs.microphone.as_ref().map(|m| m.id.clone()));
            let state = AppState {
                account: session.as_ref().map(account::view),
                prefs,
                platform: util::platform().into(),
                version: diary_api::CLIENT_VERSION.into(),
                min_server_version: diary_api::MIN_SERVER_VERSION.into(),
                repo_url: diary_api::REPO_URL.into(),
                ..AppState::default()
            };
            Core {
                files,
                engine,
                transport,
                recorder,
                events,
                state: Mutex::new(state),
                inner: Mutex::new(Inner {
                    session,
                    online: true,
                    ..Inner::default()
                }),
                sync_asks: Mutex::new(None),
                hint_seq: AtomicU64::new(0),
                awake: Mutex::new(None),
            }
        })
    }

    /// Called once the app has launched: opens the diary, finishes what an interruption left
    /// half-done, syncs, and keeps syncing.
    pub fn start(self: &Arc<Self>) {
        self.refresh_permission();
        self.start_sync_thread();
        self.open_diary();
    }

    pub fn state(&self) -> AppState {
        lock(&self.state).clone()
    }

    /// Changes the state and tells the windows.
    fn update(&self, change: impl FnOnce(&mut AppState)) {
        let snapshot = {
            let mut state = lock(&self.state);
            change(&mut state);
            state.clone()
        };
        (self.events.state)(&snapshot);
    }

    fn session(&self) -> Option<Session> {
        lock(&self.inner).session.clone()
    }

    fn prefs(&self) -> Prefs {
        lock(&self.state).prefs.clone()
    }

    /// Changes this computer's own settings and keeps them.
    pub fn set_prefs(&self, change: impl FnOnce(&mut Prefs)) {
        let before = self.prefs();
        let mut prefs = before.clone();
        change(&mut prefs);
        // The app is never hidden from both the menu bar and the Dock: there would be no
        // way left to open it. The one not just turned off comes back.
        if !prefs.show_in_menu_bar && !prefs.show_in_dock {
            if before.show_in_dock {
                prefs.show_in_menu_bar = true;
            } else {
                prefs.show_in_dock = true;
            }
        }
        let saved = serde_json::to_vec_pretty(&prefs)
            .map_err(std::io::Error::other)
            .and_then(|data| files::write_whole(&self.files.dir.join("prefs.json"), &data))
            .is_ok();
        self.recorder
            .use_microphone(prefs.microphone.as_ref().map(|m| m.id.clone()));
        // When they cannot be kept, they hold for this run.
        self.update(|state| state.prefs = prefs);
        if !saved {
            self.fail(Failure::NotKept);
        }
    }

    /// Takes the saved global hotkey with `register` (the system's). One another app holds is
    /// kept all the same, and Settings says so: it is tried again when Settings opens, and at
    /// the next launch.
    pub fn take_hotkey(&self, register: impl FnOnce(&str) -> bool) {
        let held = self.prefs().hotkey.is_some_and(|keys| !register(&keys));
        self.hotkey_held(held);
    }

    /// Whether the saved hotkey is held by another app, and so records nothing.
    pub fn hotkey_held(&self, held: bool) {
        self.update(|state| state.hotkey_held = held);
    }

    /// Says that something the user asked for could not be done.
    pub fn fail(&self, what: Failure) {
        self.update(|state| {
            let id = state.failure.map_or(1, |f| f.id.wrapping_add(1));
            state.failure = Some(Failed { id, what });
        });
    }

    /// Says something in the display for a few seconds.
    fn say(self: &Arc<Self>, hint: Hint) {
        let seq = self.hint_seq.fetch_add(1, Ordering::SeqCst) + 1;
        self.update(|state| state.hint = hint);
        if hint == Hint::None {
            return;
        }
        // "Not allowed" stays longer: it is the way to the setting, and has to be found.
        let seconds = if hint == Hint::PermissionDenied {
            12
        } else {
            4
        };
        let core = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(seconds));
            if core.hint_seq.load(Ordering::SeqCst) == seq {
                core.update(|state| state.hint = Hint::None);
            }
        });
    }

    fn refresh_permission(&self) {
        use diary_audio::permission::Permission as P;
        let permission = match diary_audio::permission::status() {
            P::Granted => state::Permission::Granted,
            P::Denied => state::Permission::Denied,
            P::NotAsked => state::Permission::NotAsked,
        };
        self.update(|state| state.permission = Some(permission));
    }

    /// Everything the diary holds, for the windows to list.
    pub fn diary_data(&self) -> Option<DiaryData> {
        lock(&self.inner).session.as_ref()?;
        let local = self.engine.snapshot().ok()?;
        Some(DiaryData {
            entries: local.entries,
            tags: local.tags,
            audio: local.audio,
            outbox: local.outbox,
            server_audio: self.engine.server_audio().unwrap_or_default(),
            settings: self.engine.settings().ok().flatten().unwrap_or_default(),
        })
    }
}

#[cfg(test)]
mod tests;
