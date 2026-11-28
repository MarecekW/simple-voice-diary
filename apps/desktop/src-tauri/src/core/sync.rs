//! Sync and its schedule: one cycle at a time on a thread of its own; the server is asked whether
//! it is there first, and while it is not, the app waits longer each time (`retry_wait_ms`) unless
//! somebody asks. It runs at launch, every minute, when the network changes, on wake, coming to the
//! front and after a recording. Afterwards it keeps the right stored copies here.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant};

use diary_api::{AppUpdate, Method, Session, VersionStanding, types};
use diary_sync::rules::{CacheInput, instant_ms, plan_cache, retry_wait_ms};
use diary_sync::{AudioState, Auth};
use serde::Serialize;
use ts_rs::TS;

use std::path::Path;

use super::files::{Files, size};
use super::state::{
    CacheStatus, CacheWaiting, Failure, Problem, Reach, ServerInfo, ServerStorage, SyncRun, Update,
};
use super::{Core, lock, util};
use crate::media::MediaServer;

const EVERY: Duration = Duration::from_secs(60);
/// How often the network's ways out are looked at.
const NETWORK_EVERY: Duration = Duration::from_secs(5);
/// Stored copies are not fetched in the background below this much free space.
const CACHE_FLOOR_BYTES: u64 = 1024 * 1024 * 1024;
const HISTORY: usize = 30;
const DAY_MS: f64 = 86_400_000.0;

/// Where an entry's audio plays from.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AudioSource {
    pub url: String,
    /// A capture made here is not skipped through: an ADTS file has no stated length, and the
    /// web engines only estimate it, each its own way.
    pub seekable: bool,
}

impl Core {
    pub(super) fn start_sync_thread(self: &Arc<Self>) {
        let (asks, asked) = mpsc::channel::<bool>();
        *lock(&self.sync_asks) = Some(asks);
        let core = Arc::clone(self);
        std::thread::Builder::new()
            .name("sync".into())
            .spawn(move || {
                let mut last = Instant::now();
                let mut ways = network().1;
                loop {
                    match asked.recv_timeout(NETWORK_EVERY) {
                        Ok(mut force) => {
                            // Asks that came in while one ran collapse into one more run.
                            while let Ok(more) = asked.try_recv() {
                                force |= more;
                            }
                            core.sync_once(force);
                            last = Instant::now();
                        }
                        Err(RecvTimeoutError::Disconnected) => return,
                        Err(RecvTimeoutError::Timeout) => {
                            let (online, now_ways) = network();
                            // A real change of the way out (another Wi-Fi, a cable, a VPN
                            // coming up) is a reason to try at once, however long the app had
                            // decided to wait for a server it could not reach.
                            let changed = online && now_ways != ways;
                            ways = now_ways;
                            lock(&core.inner).online = online;
                            if changed || last.elapsed() >= EVERY {
                                core.sync_once(changed);
                                last = Instant::now();
                            }
                        }
                    }
                }
            })
            .expect("the sync thread starts");
    }

    /// Asks for a sync. `force`: somebody asked for it, or the app came to the front, woke or
    /// saved a recording; it does not wait for the server's back-off.
    pub fn ask_sync(&self, force: bool) {
        if let Some(asks) = lock(&self.sync_asks).as_ref() {
            let _ = asks.send(force);
        }
    }

    fn sync_once(self: &Arc<Self>, force: bool) {
        let Some(session) = self.session() else {
            return;
        };
        // Signed out by the server: nothing more is sent; the sign-out happens when the
        // recording ends.
        if session.must_change_password || lock(&self.inner).sign_out_waits {
            return;
        }
        if !force
            && lock(&self.state)
                .retry_at_ms
                .is_some_and(|at| util::now_ms() < at)
        {
            return;
        }
        self.update(|state| state.syncing = true);
        self.run_sync(&session);
        self.update(|state| state.syncing = false);
        self.tend_cache_aside();
    }

    /// Fetching stored copies can take minutes (the first sign-in fetches sixty days): it runs
    /// on a thread of its own, one round at a time, and a sync asked for meanwhile runs.
    pub(super) fn tend_cache_aside(self: &Arc<Self>) {
        if std::mem::replace(&mut lock(&self.inner).tending, true) {
            return;
        }
        let core = Arc::clone(self);
        std::thread::spawn(move || {
            core.tend_cache();
            lock(&core.inner).tending = false;
        });
    }

    fn run_sync(self: &Arc<Self>, session: &Session) {
        let started = Instant::now();
        let started_ms = util::now_ms();
        let reach = self.probe(session);
        // Signed out, or in as somebody else, while the server was asked: what this run found
        // is not the account's that is here now, and its Sync place must not show it.
        if !self.still_signed_in_as(session) {
            return;
        }
        self.update(|state| state.reach = reach);
        if reach == Reach::Ok {
            self.cycle(session);
        } else {
            self.unreachable(reach);
        }
        if !self.still_signed_in_as(session) {
            return;
        }
        let id = {
            let mut inner = lock(&self.inner);
            inner.next_run_id += 1;
            inner.next_run_id
        };
        self.update(|state| {
            let ok = !state.sync_failed && !state.outdated && !state.server_too_old;
            state.history.insert(
                0,
                SyncRun {
                    id,
                    at_ms: started_ms,
                    seconds: started.elapsed().as_secs_f64(),
                    ok,
                    reach: state.reach,
                },
            );
            state.history.truncate(HISTORY);
            state.update = diary_api::update(
                state.server.as_ref().map_or("", |s| s.version.as_str()),
                state.outdated,
            )
            .map(|u| match u {
                AppUpdate::Available(v) => Update::Available(v),
                AppUpdate::Needed(v) => Update::Needed(v),
            });
            // The page of the version to get: its release, or the latest while the server
            // has not said which.
            state.update_page = state.update.as_ref().map(|u| match u {
                Update::Available(v) | Update::Needed(v) if !v.is_empty() => {
                    diary_api::notes_url(v)
                }
                _ => diary_api::RELEASES_URL.into(),
            });
        });
    }

    fn cycle(self: &Arc<Self>, session: &Session) {
        let server = lock(&self.state)
            .server
            .as_ref()
            .map(|s| s.version.clone())
            .unwrap_or_default();
        // A server older than this app needs could misread what it is sent: nothing is sent
        // until it is updated. Everything stays here, and recording goes on.
        let too_old = diary_api::standing(&server, diary_api::CLIENT_VERSION)
            == VersionStanding::ServerTooOld;
        self.update(|state| state.server_too_old = too_old);
        if too_old {
            return;
        }
        self.refresh_me(session);
        // Every request of the cycle goes out with this session's token, and none once somebody
        // has signed out or in as another account meanwhile.
        lock(&self.inner).cycle_token = Some(session.token.clone());
        self.transport.set_client(Some(session.client()));
        let synced = self.engine.sync();
        self.transport.set_client(None);
        lock(&self.inner).cycle_token = None;
        // Signed out, or in as somebody else, while the cycle ran: what it ended with is not
        // the session that is here now, and acting on it (a sign-out above all) would be wrong.
        if !self.still_signed_in_as(session) {
            return;
        }
        let Ok(local) = synced.and_then(|()| self.engine.snapshot()) else {
            self.update(|state| state.sync_failed = true);
            return;
        };
        if local.user != session.database_key() {
            return;
        }
        // The cycle ends early on any failure; what is left unsent tells whether it did.
        let versions: HashMap<&str, i64> = local
            .entries
            .iter()
            .map(|e| (e.id.as_str(), e.version))
            .collect();
        let failed = local.auth == Auth::SignedIn
            && (local.outbox.iter().any(|item| item.parked != Some(true))
                || local.audio.iter().any(|a| {
                    a.state == AudioState::Pending
                        && versions.get(a.entry_id.as_str()).copied().unwrap_or(0) > 0
                }));
        let problem = if failed {
            self.engine.last_problem()
        } else {
            None
        };
        self.update(|state| {
            state.sync_failed = failed;
            state.outdated = local.auth == Auth::Outdated;
            state.problem = problem.as_ref().map(|p| Problem {
                at_ms: p.at_ms as f64,
                status: p.status,
                code: p.code.clone(),
            });
        });
        // A connection that went away in the middle is not an error of the sync: the server
        // is asked again, and if it is gone, the app says so and waits.
        if failed && problem.as_ref().map_or(0, |p| p.status) == 0 {
            let reach = self.probe(session);
            if !self.still_signed_in_as(session) {
                return;
            }
            self.update(|state| state.reach = reach);
            if reach != Reach::Ok {
                return self.unreachable(reach);
            }
        }
        lock(&self.inner).failures = 0;
        self.update(|state| state.retry_at_ms = None);
        match local.auth {
            // Revoked or disabled. The local data stays; only the token is gone. A recording
            // in progress is not cut short: its marker names its account, and the sign-out
            // waits until it has ended and been saved into that account's diary.
            Auth::SignedOut => {
                let recording = lock(&self.inner).recording.is_some();
                if recording {
                    lock(&self.inner).sign_out_waits = true;
                } else {
                    self.sign_out_for_server();
                }
            }
            Auth::PasswordChangeRequired => {
                self.set_session(|s| s.must_change_password = true);
            }
            _ => {}
        }
    }

    /// Whether the session a piece of work began with is still the one signed in.
    fn still_signed_in_as(&self, session: &Session) -> bool {
        lock(&self.inner)
            .session
            .as_ref()
            .is_some_and(|now| now.token == session.token)
    }

    /// The server could not be asked: wait, longer each time, and say why.
    fn unreachable(&self, reach: Reach) {
        let failures = {
            let mut inner = lock(&self.inner);
            inner.failures += 1;
            inner.failures
        };
        let wait = retry_wait_ms(failures) as f64;
        self.update(|state| {
            state.retry_at_ms = Some(util::now_ms() + wait);
            state.sync_failed = true;
            state.problem = Some(Problem {
                at_ms: util::now_ms(),
                status: 0,
                code: if reach == Reach::Offline {
                    "offline"
                } else {
                    "unreachable"
                }
                .into(),
            });
        });
    }

    /// A short question to the server, so that being unreachable is known in seconds.
    fn probe(&self, session: &Session) -> Reach {
        if !lock(&self.inner).online {
            return Reach::Offline;
        }
        let asked = Instant::now();
        let Ok(answer) = session.client().probe("/healthz") else {
            return Reach::Unreachable;
        };
        let Some(health) = answer
            .json()
            .filter(|_| answer.ok())
            .and_then(|body| serde_json::from_value::<types::HealthDto>(body).ok())
        else {
            return Reach::Unreachable;
        };
        let ping_ms = asked.elapsed().as_millis() as u32;
        if !self.still_signed_in_as(session) {
            return Reach::Ok;
        }
        self.update(|state| {
            state.server = Some(ServerInfo {
                version: health.version,
                at_ms: util::now_ms(),
                ping_ms,
            });
        });
        Reach::Ok
    }

    /// At every sync: how full the server is. Once per run of the app also what it says
    /// about this account and its limits, which may have changed since the session was saved.
    fn refresh_me(&self, asking: &Session) {
        let Ok(me) =
            asking
                .client()
                .call::<types::MeDto>(Method::Get, "/api/v1/auth/me", &[], None)
        else {
            return;
        };
        // Signed out, or in as somebody else, while the answer was on its way: not theirs.
        if !self.still_signed_in_as(asking) {
            return;
        }
        let storage = match me.server.storage {
            types::MeDtoServerStorage::Low => ServerStorage::Low,
            types::MeDtoServerStorage::Full => ServerStorage::Full,
            _ => ServerStorage::Ok,
        };
        self.update(|state| state.server_storage = storage);
        if std::mem::replace(&mut lock(&self.inner).me_asked, true) {
            return;
        }
        // Not the user's doing: one that cannot be written is written by the next launch.
        self.set_session(|s| {
            s.display_name = me.user.display_name.clone();
            s.is_admin = me.user.role == types::MeDtoUserRole::Admin;
            s.limits = super::account::limits(&me.limits);
        });
    }

    /// Keeps the right audio here: fetches the stored copies of the chosen window's entries
    /// so they play at once and offline, and clears out what aged past it. One at a time,
    /// never while recording, never below the floor of free space.
    pub(super) fn tend_cache(self: &Arc<Self>) {
        let Some(session) = self.session() else {
            return;
        };
        if lock(&self.inner).recording.is_some() {
            return;
        }
        let Ok(local) = self.engine.snapshot() else {
            return;
        };
        let (cached, _) = self.cached_files();
        let captures = self.capture_ids();
        let plan = plan_cache(&CacheInput {
            entries: &local.entries,
            audio: &local.audio,
            cached: &cached,
            captures: &captures,
            now_ms: util::now_ms() as i64,
            window_days: self.prefs().cache_days,
        });
        for id in &plan.drop_cached {
            let _ = std::fs::remove_file(self.files.cached(id));
        }
        for id in &plan.drop_capture {
            let _ = std::fs::remove_file(self.files.capture(id));
        }
        // What a download cut off (the app quit, the network went) left behind.
        for (_, path) in Files::ids_in(&self.files.cache, ".part") {
            let _ = std::fs::remove_file(path);
        }
        self.measure_cache();
        let waiting = || -> Option<CacheWaiting> {
            if lock(&self.state).reach != Reach::Ok {
                return Some(CacheWaiting::Offline);
            }
            (util::free_bytes(&self.files.cache).unwrap_or(u64::MAX) < CACHE_FLOOR_BYTES)
                .then_some(CacheWaiting::Space)
        };
        let now_waiting = if plan.download.is_empty() {
            None
        } else {
            waiting()
        };
        self.update(|state| state.cache.waiting = now_waiting);
        if now_waiting.is_some() || plan.download.is_empty() {
            return;
        }
        let total = plan.download.len() as u32;
        self.update(|state| state.cache.fetching = Some((0, total)));
        for (done, id) in plan.download.iter().enumerate() {
            if lock(&self.inner).recording.is_some() {
                break;
            }
            if let Some(reason) = waiting() {
                self.update(|state| state.cache.waiting = Some(reason));
                break;
            }
            // A failure simply ends this round; the next sync tries again.
            if !self.fetch_stored_copy(id, &session, false) {
                break;
            }
            self.update(|state| state.cache.fetching = Some((done as u32 + 1, total)));
        }
        self.update(|state| state.cache.fetching = None);
        self.measure_cache();
    }

    /// Copies here (and when each was last used, in ms) and their sizes.
    fn cached_files(&self) -> (HashMap<String, i64>, HashMap<String, u64>) {
        let mut used = HashMap::new();
        let mut sizes = HashMap::new();
        for (id, path) in Files::ids_in(&self.files.cache, ".m4a") {
            let meta = std::fs::metadata(&path).ok();
            let at = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(util::now_ms() as i64, |d| d.as_millis() as i64);
            used.insert(id.clone(), at);
            sizes.insert(id, meta.map_or(0, |m| m.len()));
        }
        (used, sizes)
    }

    fn capture_ids(&self) -> HashSet<String> {
        Files::ids_in(&self.files.captures, ".aac")
            .into_iter()
            .filter(|(_, path)| size(path) > 0)
            .map(|(id, _)| id)
            .collect()
    }

    /// Counts what is kept and which entries can play without the server.
    pub(super) fn measure_cache(&self) {
        let (cached, sizes) = self.cached_files();
        let captures = self.capture_ids();
        let pinned = self.pinned_ms();
        let mut extra = (0u32, 0u64);
        if let Some(days) = self.prefs().cache_days {
            for (id, size) in &sizes {
                if pinned
                    .get(id)
                    .is_some_and(|at| util::now_ms() - at > f64::from(days) * DAY_MS)
                {
                    extra = (extra.0 + 1, extra.1 + size);
                }
            }
        }
        let mut playable: Vec<String> = cached.keys().cloned().chain(captures).collect();
        playable.sort();
        playable.dedup();
        let status = CacheStatus {
            playable,
            copies: cached.len() as u32,
            bytes: sizes.values().sum::<u64>() as f64,
            extra_count: extra.0,
            extra_bytes: extra.1 as f64,
            ..lock(&self.state).cache.clone()
        };
        self.update(|state| state.cache = status);
    }

    fn pinned_ms(&self) -> HashMap<String, f64> {
        self.engine
            .snapshot()
            .map(|local| {
                local
                    .entries
                    .iter()
                    .filter_map(|e| Some((e.id.clone(), instant_ms(&e.pinned_at)? as f64)))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Chooses how many days of recordings this computer keeps, `None` for all.
    pub fn choose_cache(self: &Arc<Self>, days: Option<u32>) {
        self.set_prefs(|prefs| prefs.cache_days = days);
        self.tend_cache_aside();
    }

    /// Removes the copies of older entries kept only because they were played lately; they
    /// are fetched again if played. Copies inside the window and recordings the server does
    /// not have yet are never touched.
    pub fn remove_older_copies(&self) {
        let Some(days) = self.prefs().cache_days else {
            return;
        };
        let pinned = self.pinned_ms();
        for (id, _) in Files::ids_in(&self.files.cache, ".m4a") {
            let old = pinned
                .get(&id)
                .is_none_or(|at| util::now_ms() - at > f64::from(days) * DAY_MS);
            if old {
                let _ = std::fs::remove_file(self.files.cached(&id));
            }
        }
        self.measure_cache();
    }

    /// Downloads the server's stored copy of an entry into the cache. True when it is there.
    fn fetch_stored_copy(&self, entry_id: &str, session: &Session, report: bool) -> bool {
        let target = self.files.cached(entry_id);
        if size(&target) > 0 {
            return true;
        }
        let path = format!("/api/v1/entries/{entry_id}/audio");
        let mut progress = |share: f64| {
            if report {
                (self.events.fetched)((entry_id.to_owned(), share));
            }
        };
        session
            .client()
            .download(&path, &target, &mut progress)
            .is_ok()
    }

    /// A local file to play an entry from: the stored copy when there is one (fetched now if
    /// need be), else the capture made here, and whether it may be skipped through.
    fn local_audio(&self, entry_id: &str) -> Option<(std::path::PathBuf, bool)> {
        let ready = self.engine.snapshot().ok().is_some_and(|local| {
            local
                .entries
                .iter()
                .any(|e| e.id == entry_id && e.audio_status == diary_sync::AudioStatus::Ready)
        });
        if let Some(session) = self.session()
            && ready
            && self.fetch_stored_copy(entry_id, &session, true)
        {
            let copy = self.files.cached(entry_id);
            // Touched, so the cache keeps what was played lately.
            let _ = std::fs::File::options()
                .append(true)
                .open(&copy)
                .and_then(|f| f.set_modified(std::time::SystemTime::now()));
            self.measure_cache();
            return Some((copy, true));
        }
        let capture = self.files.capture(entry_id);
        (size(&capture) > 0).then_some((capture, false))
    }

    /// Where the window's player finds an entry's audio, as a URL of the media server.
    pub fn audio_source(&self, entry_id: &str, media: &MediaServer) -> Option<AudioSource> {
        let (path, seekable) = self.local_audio(entry_id)?;
        let folder = if seekable { "cache" } else { "captures" };
        let name = path.file_name()?.to_string_lossy().into_owned();
        Some(AudioSource {
            url: media.url(folder, &name),
            seekable,
        })
    }

    /// Makes an entry's audio ready to be saved, and gives its file ending; says why not
    /// when it cannot be had.
    pub fn prepare_audio(self: &Arc<Self>, entry_id: &str) -> Option<String> {
        let Some((path, _)) = self.local_audio(entry_id) else {
            self.audio_missing();
            return None;
        };
        Some(path.extension()?.to_string_lossy().into_owned())
    }

    /// A copy of an entry's audio under a readable name, for the system's share picker. A
    /// sharing service may read its copy after the picker has closed, so the copies are
    /// cleared before the next share, never right after.
    pub fn copy_to_share(
        self: &Arc<Self>,
        entry_id: &str,
        name: &str,
    ) -> Option<std::path::PathBuf> {
        let Some((source, _)) = self.local_audio(entry_id) else {
            self.audio_missing();
            return None;
        };
        let folder = std::env::temp_dir().join("simple-voice-diary-share");
        let _ = std::fs::remove_dir_all(&folder);
        let copy = folder.join(Path::new(name).file_name()?);
        let copied = std::fs::create_dir_all(&folder)
            .and_then(|()| std::fs::copy(&source, &copy))
            .is_ok();
        if !copied {
            self.fail(Failure::Share);
        }
        copied.then_some(copy)
    }

    /// Copies an entry's audio to `target`. A file already there (the dialog has asked
    /// whether to replace it) is replaced only once the new copy exists, never deleted first.
    pub fn save_audio(self: &Arc<Self>, entry_id: &str, target: &Path) -> bool {
        let written = self.local_audio(entry_id).is_some_and(|(source, _)| {
            let staged = target.with_extension(format!("{}.part", util::new_id()));
            let copied =
                std::fs::copy(&source, &staged).is_ok() && std::fs::rename(&staged, target).is_ok();
            if !copied {
                let _ = std::fs::remove_file(&staged);
            }
            copied
        });
        if !written {
            self.fail(Failure::SaveAudio);
        }
        written
    }

    /// An entry's audio was asked for and is not here: online, a copy that could not be
    /// fetched is a failure; offline, it is not here.
    fn audio_missing(&self) {
        let reachable = lock(&self.state).reach == Reach::Ok;
        self.fail(if reachable {
            Failure::AudioUnfetched
        } else {
            Failure::AudioNotHere
        });
    }
}

/// Whether this computer has a way out, and which (by name and address): another Wi-Fi, a
/// cable or a VPN coming up or going down changes them.
fn network() -> (bool, String) {
    let Ok(interfaces) = if_addrs::get_if_addrs() else {
        return (true, String::new());
    };
    let mut ways: Vec<String> = interfaces
        .iter()
        .filter(|i| !i.is_loopback())
        .map(|i| format!("{}={}", i.name, i.ip()))
        .collect();
    ways.sort();
    (!ways.is_empty(), ways.join(","))
}
