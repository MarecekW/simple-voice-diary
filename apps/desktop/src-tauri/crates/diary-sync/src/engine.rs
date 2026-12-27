//! The Rust sync engine, the twin of packages/core/src/sync/sync-engine.ts. Everything it knows
//! about the server is in the conformance vectors; a rule changes there first.
//!
//! Rules every engine follows:
//! - Local actions (`apply`) wait only for other database writes, never for the network.
//! - Network operations do not overlap: a second call waits for the first.
//! - `apply` never touches the network. Triggers that start a sync live outside the engine.
//! - `push`, `pull`, `upload_audio` and `sync` return normally when a request fails or is
//!   refused: the outcome is visible in the state. They fail only for a bug: a database that
//!   cannot be written or a reply that is not what the protocol says.
//! - Local state belongs to one user. Signing in as another user switches to that user's
//!   state; nothing of the previous user is shown or sent.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use diary_api::Method;
use rusqlite::{Connection, TransactionBehavior};
use serde_json::Value;

use crate::SyncError;
use crate::model::{
    AudioState, Auth, Cursor, Fields, LocalAction, LocalState, Operation, OutboxItem, ServerAudio,
    UserSettings,
};
use crate::store::{Applied, Store, migrate};
use crate::transport::{SyncRequest, SyncResponse, SyncTransport};

const API: &str = "/api/v1";

/// Why the last request did not succeed: the HTTP status (0: no answer) and the server's
/// error code ("network" when there was no answer; "not-from-the-server" when the answer
/// carried no code of ours, e.g. a proxy's error page).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProblem {
    /// Milliseconds since 1970.
    pub at_ms: i64,
    pub status: u16,
    pub code: String,
}

/// What a response means for the item that caused it.
enum Outcome {
    Ok,
    Retry,
    Stop,
    EntryDeleted,
    Refused,
    Resync,
    AudioConflict,
}

type Database = Arc<Mutex<Connection>>;

/// Told the id of an entry the server purged.
pub type PurgedHook = Box<dyn Fn(&str) + Send + Sync>;

/// Opens (creating if needed) the local database for one user key. Different users never
/// share one. Called once per key.
pub type OpenStore = Box<dyn Fn(&str) -> rusqlite::Result<Connection> + Send + Sync>;

pub struct EngineOptions {
    pub transport: Box<dyn SyncTransport>,
    pub open_store: OpenStore,
    /// Source of ids for new outbox items. Must give lower-case UUIDs.
    pub next_mutation_id: Box<dyn Fn() -> String + Send + Sync>,
    /// Current time as an ISO-8601 UTC string with milliseconds.
    pub now: Box<dyn Fn() -> String + Send + Sync>,
    /// Called after the engine removed an entry for good (a purge), so its local audio can go.
    pub on_entry_purged: Option<PurgedHook>,
    /// Called after any change to local data, so the UI can read again.
    pub on_change: Option<Box<dyn Fn() + Send + Sync>>,
}

struct Current {
    user: String,
    databases: HashMap<String, Database>,
}

pub struct SyncEngine {
    options: EngineOptions,
    current: Mutex<Current>,
    /// Held for the whole of a network operation, so they never overlap.
    network: Mutex<()>,
    last_problem: Mutex<Option<SyncProblem>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // A panic elsewhere does not make the data wrong: each change is one transaction.
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Opens each user's database as a file `diary_<key>.sqlite` in `directory`: what the app
/// passes as `open_store`.
pub fn file_store(directory: std::path::PathBuf) -> OpenStore {
    Box::new(move |key| Connection::open(directory.join(format!("diary_{key}.sqlite"))))
}

impl SyncEngine {
    pub fn new(options: EngineOptions) -> Self {
        Self {
            options,
            current: Mutex::new(Current {
                user: String::new(),
                databases: HashMap::new(),
            }),
            network: Mutex::new(()),
            last_problem: Mutex::new(None),
        }
    }

    /// The last answer from the server that was not a success, or a request that got none.
    pub fn last_problem(&self) -> Option<SyncProblem> {
        lock(&self.last_problem).clone()
    }

    // Local state

    /// A local change: updates local data and the outbox in one transaction.
    pub fn apply(&self, action: LocalAction) -> Result<(), SyncError> {
        if let LocalAction::SignIn { user } = &action {
            lock(&self.current).user = user.clone();
            return self.write(&self.database()?, |store| store.set_auth(Auth::SignedIn));
        }
        let now = (self.options.now)();
        let mut next = || (self.options.next_mutation_id)();
        self.write(&self.database()?, |store| match &action {
            LocalAction::CreateEntry(entry) => store.create(entry, next()),
            LocalAction::EditEntry {
                id,
                fields,
                tags_add,
                tags_remove,
                tags_order,
            } => store.edit(
                id,
                fields,
                tags_add,
                tags_remove,
                tags_order.as_deref(),
                &mut next,
            ),
            LocalAction::DeleteEntry { id } => store.set_deleted(id, Some(&now), &mut next),
            LocalAction::RestoreEntry { id } => store.set_deleted(id, None, &mut next),
            LocalAction::AudioRecorded {
                entry_id,
                sha256,
                duration_ms,
            } => store.put_audio(&crate::model::AudioFile {
                entry_id: entry_id.clone(),
                sha256: sha256.clone(),
                duration_ms: *duration_ms,
                state: AudioState::Pending,
            }),
            LocalAction::ResendRefused => store.resend_refused(),
            LocalAction::SignIn { .. } => Ok(()),
        })
    }

    /// Everything held for the current user.
    pub fn snapshot(&self) -> Result<LocalState, SyncError> {
        let user = lock(&self.current).user.clone();
        self.read(&self.database()?, |store| store.snapshot(&user))
    }

    /// The server's length and loudness for each entry whose audio it has processed.
    pub fn server_audio(&self) -> Result<BTreeMap<String, ServerAudio>, SyncError> {
        self.read(&self.database()?, |store| store.server_audio())
    }

    /// The user's settings as last pulled; None before the first pull.
    pub fn settings(&self) -> Result<Option<UserSettings>, SyncError> {
        self.read(&self.database()?, |store| store.settings())
    }

    /// Replaces all local state and switches to its user. For tests.
    #[doc(hidden)]
    pub fn load(&self, state: &LocalState) -> Result<(), SyncError> {
        lock(&self.current).user = state.user.clone();
        self.write(&self.database()?, |store| store.replace_all(state))
    }

    // Network operations

    /// Sends outbox items in order. Stops at the first request that fails.
    pub fn push(&self) -> Result<(), SyncError> {
        let _serial = lock(&self.network);
        self.ask_again_if_outdated()?;
        self.push_now().map(|_| ())
    }

    /// Fetches and applies change pages until there are no more.
    pub fn pull(&self) -> Result<(), SyncError> {
        let _serial = lock(&self.network);
        self.ask_again_if_outdated()?;
        self.pull_now().map(|_| ())
    }

    /// Uploads pending audio for entries the server has confirmed (version > 0).
    pub fn upload_audio(&self) -> Result<(), SyncError> {
        let _serial = lock(&self.network);
        self.ask_again_if_outdated()?;
        self.upload_now().map(|_| ())
    }

    /// push, then pull, then upload_audio. A failed request ends the cycle.
    pub fn sync(&self) -> Result<(), SyncError> {
        let _serial = lock(&self.network);
        self.ask_again_if_outdated()?;
        if self.push_now()? && self.pull_now()? {
            self.upload_now()?;
        }
        Ok(())
    }

    /// "Too old" is the server's answer to this version of the app, not a state of the
    /// account: the app may have been updated since. So every sync asks again, and a 426 says
    /// it once more (vector client-outdated-still-records).
    fn ask_again_if_outdated(&self) -> Result<(), SyncError> {
        self.write(&self.database()?, |store| {
            if store.auth()? == Auth::Outdated {
                store.set_auth(Auth::SignedIn)?;
            }
            Ok(())
        })
    }

    // What the operations share

    /// The current user's database. An operation keeps the one it started with, so a reply
    /// that arrives after the user changed is written where its request came from.
    fn database(&self) -> Result<Database, SyncError> {
        let mut current = lock(&self.current);
        let user = current.user.clone();
        if let Some(open) = current.databases.get(&user) {
            return Ok(open.clone());
        }
        let mut connection = (self.options.open_store)(&user)?;
        migrate(&mut connection)?;
        let database = Arc::new(Mutex::new(connection));
        current.databases.insert(user, database.clone());
        Ok(database)
    }

    fn read<T>(
        &self,
        database: &Database,
        body: impl FnOnce(&Store) -> Result<T, SyncError>,
    ) -> Result<T, SyncError> {
        let mut connection = lock(database);
        let transaction = connection.transaction()?;
        let result = body(&Store { db: &transaction })?;
        transaction.commit()?;
        Ok(result)
    }

    /// One transaction, then the UI is told.
    fn write<T>(
        &self,
        database: &Database,
        body: impl FnOnce(&Store) -> Result<T, SyncError>,
    ) -> Result<T, SyncError> {
        let result = {
            let mut connection = lock(database);
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let result = body(&Store { db: &transaction })?;
            transaction.commit()?;
            result
        };
        self.changed();
        Ok(result)
    }

    fn changed(&self) {
        if let Some(on_change) = &self.options.on_change {
            on_change();
        }
    }

    fn user(&self) -> String {
        lock(&self.current).user.clone()
    }

    fn signed_in(&self, database: &Database) -> Result<bool, SyncError> {
        Ok(self.read(database, |store| store.auth())? == Auth::SignedIn)
    }

    /// The response, or None when none arrived.
    fn send(&self, request: &SyncRequest) -> Option<SyncResponse> {
        self.options.transport.send(request).ok()
    }

    fn error_code(response: Option<&SyncResponse>) -> String {
        response
            .and_then(|r| r.body.as_ref())
            .and_then(|b| b.get("code"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    }

    /// The answers that end the cycle and say something about this device's sign-in.
    fn auth_state(status: u16, code: &str) -> Option<Auth> {
        match (status, code) {
            (401, _) => Some(Auth::SignedOut),
            (403, "auth.password_change_required") => Some(Auth::PasswordChangeRequired),
            (426, _) => Some(Auth::Outdated),
            _ => None,
        }
    }

    fn classify(
        &self,
        database: &Database,
        response: Option<&SyncResponse>,
    ) -> Result<Outcome, SyncError> {
        let Some(response) = response else {
            *lock(&self.last_problem) = Some(SyncProblem {
                at_ms: now_ms(),
                status: 0,
                code: "network".into(),
            });
            return Ok(Outcome::Retry);
        };
        if (200..300).contains(&response.status) {
            return Ok(Outcome::Ok);
        }
        let code = Self::error_code(Some(response));
        *lock(&self.last_problem) = Some(SyncProblem {
            at_ms: now_ms(),
            status: response.status,
            code: if code.is_empty() {
                "not-from-the-server".into()
            } else {
                code.clone()
            },
        });
        // Without the server's own code, the answer is not the server's: a reverse proxy's
        // limit, a captive portal's page, a basic-auth 401. Sending again later can help;
        // nothing is refused for good and nobody is signed out (vector proxy-error-is-retried).
        if code.is_empty() {
            return Ok(Outcome::Retry);
        }
        if let Some(auth) = Self::auth_state(response.status, &code) {
            let mut connection = lock(database);
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Store { db: &transaction }.set_auth(auth)?;
            transaction.commit()?;
            return Ok(Outcome::Stop);
        }
        Ok(match (response.status, code.as_str()) {
            (409, "sync.resync") => Outcome::Resync,
            (409, "entry.deleted") => Outcome::EntryDeleted,
            (409, "audio.exists") => Outcome::AudioConflict,
            (400, "request.aborted") | (429, _) | (507, _) | (500.., _) => Outcome::Retry,
            // 400, 404, 413, 415, 422 and any other 4xx: sending it again cannot help.
            _ => Outcome::Refused,
        })
    }

    // Push

    fn request_for(item: &OutboxItem) -> SyncRequest {
        let path = format!("{API}/entries/{}", item.entry_id);
        match item.op {
            Operation::Delete => {
                let mut request = SyncRequest::new(Method::Delete, path);
                request
                    .query
                    .insert("mutationId".into(), item.mutation_id.clone());
                request
            }
            Operation::Restore => {
                let mut request = SyncRequest::new(Method::Post, format!("{path}/restore"));
                request.body = Some(serde_json::json!({ "mutationId": item.mutation_id }));
                request
            }
            Operation::Put => {
                let mut body = serde_json::Map::new();
                body.insert("mutationId".into(), item.mutation_id.clone().into());
                if let Some(fields) = &item.fields {
                    body.insert(
                        "fields".into(),
                        Value::Object(fields.clone().into_iter().collect()),
                    );
                }
                if let Some(adds) = &item.tags_add {
                    body.insert("tagsAdd".into(), adds.clone().into());
                }
                if let Some(removes) = &item.tags_remove {
                    body.insert("tagsRemove".into(), removes.clone().into());
                }
                if let Some(order) = &item.tags_order {
                    body.insert("tagsOrder".into(), order.clone().into());
                }
                let mut request = SyncRequest::new(Method::Put, path);
                request.body = Some(Value::Object(body));
                request
            }
        }
    }

    fn entry_of(response: Option<&SyncResponse>) -> Option<Fields> {
        match response?.body.as_ref()?.get("entry")? {
            Value::Object(map) => Some(map.clone().into_iter().collect()),
            _ => None,
        }
    }

    fn push_now(&self) -> Result<bool, SyncError> {
        let owner = self.user();
        let database = self.database()?;
        if !self.signed_in(&database)? {
            return Ok(false);
        }
        let outbox = self.read(&database, |store| store.outbox())?;
        // An entry with a parked item sends nothing more until the user deals with it.
        let mut blocked: HashSet<String> = outbox
            .iter()
            .filter(|row| row.item.parked == Some(true))
            .map(|row| row.item.entry_id.clone())
            .collect();
        for seq in outbox.iter().map(|row| row.seq) {
            // Read again: a local action may have removed the item while an earlier one was in flight.
            let Some(item) = self
                .read(&database, |store| store.outbox_row(seq))?
                .map(|row| row.item)
            else {
                continue;
            };
            if item.parked == Some(true) || blocked.contains(&item.entry_id) {
                continue;
            }
            // Marked sent BEFORE sending: an edit made while this request is in flight becomes a new item.
            self.write(&database, |store| store.mark_sent(seq))?;
            let response = self.send(&Self::request_for(&item));
            // Signed out and in as somebody else while it was out: the answer is not theirs, and
            // the cycle stops.
            if self.user() != owner {
                return Ok(false);
            }
            match self.classify(&database, response.as_ref())? {
                Outcome::Ok => {
                    let now = (self.options.now)();
                    self.write(&database, |store| {
                        store.remove_outbox(seq)?;
                        if let Some(entry) = Self::entry_of(response.as_ref()) {
                            store.apply_server_entry(&entry, &now)?;
                        }
                        Ok(())
                    })?;
                }
                Outcome::EntryDeleted => {
                    // Drop the refused change. For an edit, also the entry's other pending
                    // edits. The local entry, its audio and any pending restore stay: only a
                    // purge removes those.
                    self.write(&database, |store| {
                        for other in store.outbox_for(&item.entry_id)? {
                            if other.seq == seq
                                || (item.op == Operation::Put && other.item.op == Operation::Put)
                            {
                                store.remove_outbox(other.seq)?;
                            }
                        }
                        Ok(())
                    })?;
                }
                Outcome::Refused | Outcome::AudioConflict | Outcome::Resync => {
                    self.write(&database, |store| store.park(seq))?;
                    blocked.insert(item.entry_id.clone());
                }
                Outcome::Retry | Outcome::Stop => {
                    // The item stays, marked sent.
                    self.changed();
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    // Pull

    /// One transaction per page: its changes and its cursor are saved together or not at all.
    fn apply_page(
        &self,
        page: Option<&Value>,
        database: &Database,
    ) -> Result<Vec<Applied>, SyncError> {
        let malformed = || SyncError::Malformed("page of changes".into());
        let page = page.ok_or_else(malformed)?;
        let epoch = page
            .get("epoch")
            .and_then(Value::as_str)
            .ok_or_else(malformed)?;
        let changes = page
            .get("changes")
            .and_then(Value::as_array)
            .ok_or_else(malformed)?;
        let next_since = page
            .get("nextSince")
            .and_then(Value::as_f64)
            .ok_or_else(malformed)?;
        let now = (self.options.now)();
        let applied = self.write(database, |store| {
            let applied = changes
                .iter()
                .map(|change| store.apply_change(change, &now))
                .collect::<Result<Vec<_>, _>>()?;
            store.set_cursor(&Cursor {
                since: next_since as i64,
                epoch: Some(epoch.to_string()),
            })?;
            Ok(applied)
        })?;
        // Told only now, when the purge is certain to stay.
        if let Some(purged) = &self.options.on_entry_purged {
            for change in &applied {
                if let Applied::Purged(id) = change {
                    purged(id);
                }
            }
        }
        Ok(applied)
    }

    fn pull_now(&self) -> Result<bool, SyncError> {
        let owner = self.user();
        let database = self.database()?;
        if !self.signed_in(&database)? {
            return Ok(false);
        }
        // Set by a pull that starts again from zero: the entries the server still has.
        let mut seen: Option<HashSet<String>> = None;
        let mut has_more = true;
        while has_more {
            let cursor = self.read(&database, |store| store.cursor())?;
            let mut request = SyncRequest::new(Method::Get, format!("{API}/sync/changes"));
            request
                .query
                .insert("since".into(), cursor.since.to_string());
            request.query.insert("limit".into(), "500".into());
            if let Some(epoch) = &cursor.epoch {
                request.query.insert("epoch".into(), epoch.clone());
            }
            let response = self.send(&request);
            // Signed out and in as somebody else while it was out: the answer is not theirs, and
            // the cycle stops.
            if self.user() != owner {
                return Ok(false);
            }
            match self.classify(&database, response.as_ref())? {
                Outcome::Resync => {
                    let epoch = response
                        .as_ref()
                        .and_then(|r| r.body.as_ref())
                        .and_then(|b| b.get("details"))
                        .and_then(|d| d.get("epoch"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    self.write(&database, |store| {
                        store.set_cursor(&Cursor {
                            since: 0,
                            epoch: Some(epoch),
                        })
                    })?;
                    seen = Some(HashSet::new());
                }
                Outcome::Ok => {
                    let page = response.as_ref().and_then(|r| r.body.as_ref());
                    for applied in self.apply_page(page, &database)? {
                        if let (Applied::Upserted(id), Some(seen)) = (applied, seen.as_mut()) {
                            seen.insert(id);
                        }
                    }
                    has_more = page
                        .and_then(|p| p.get("hasMore"))
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                }
                _ => {
                    self.changed();
                    return Ok(false);
                }
            }
        }
        if let Some(seen) = seen {
            let mut next = || (self.options.next_mutation_id)();
            self.write(&database, |store| {
                store.reconcile_after_resync(&seen, &mut next)
            })?;
        }
        Ok(true)
    }

    // Audio

    fn upload_now(&self) -> Result<bool, SyncError> {
        let owner = self.user();
        let database = self.database()?;
        if !self.signed_in(&database)? {
            return Ok(false);
        }
        let pending: Vec<_> = self
            .read(&database, |store| store.audio())?
            .into_iter()
            .filter(|a| a.state == AudioState::Pending)
            .collect();
        for audio in pending {
            // The server must know the entry first.
            let Some(entry) = self.read(&database, |store| store.entry(&audio.entry_id))? else {
                continue;
            };
            if entry.version == 0 {
                continue;
            }
            let mut request = SyncRequest::new(
                Method::Put,
                format!("{API}/entries/{}/audio", audio.entry_id),
            );
            request
                .headers
                .insert("Content-Type".into(), "audio/aac".into());
            request
                .headers
                .insert("X-Content-SHA256".into(), audio.sha256.clone());
            request
                .headers
                .insert("X-Duration-Ms".into(), audio.duration_ms.to_string());
            request.file = Some(audio.entry_id.clone());
            let response = self.send(&request);
            // Signed out and in as somebody else while it was out: the answer is not theirs, and
            // the cycle stops.
            if self.user() != owner {
                return Ok(false);
            }
            match self.classify(&database, response.as_ref())? {
                Outcome::Ok => {
                    let now = (self.options.now)();
                    self.write(&database, |store| {
                        store.set_audio_state(&audio.entry_id, AudioState::Uploaded)?;
                        if let Some(snapshot) = Self::entry_of(response.as_ref()) {
                            store.apply_server_entry(&snapshot, &now)?;
                        }
                        Ok(())
                    })?;
                }
                Outcome::AudioConflict | Outcome::EntryDeleted => {
                    // The server will never take this file. It is kept for good and flagged.
                    self.write(&database, |store| {
                        store.set_audio_state(&audio.entry_id, AudioState::Conflict)
                    })?;
                }
                Outcome::Refused => {
                    // A damaged transfer is simply sent again next time; anything else is a conflict.
                    if Self::error_code(response.as_ref()) != "audio.hash_mismatch" {
                        self.write(&database, |store| {
                            store.set_audio_state(&audio.entry_id, AudioState::Conflict)
                        })?;
                    }
                }
                Outcome::Retry | Outcome::Stop | Outcome::Resync => {
                    self.changed();
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }
}
