// Runs the sync conformance vectors (spec/sync/vectors) against this engine. The rules
// here are the meaning of the vector format; the TypeScript runner
// (packages/core/src/sync/vector-runner.ts) implements the same rules.
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use serde::Deserialize;
use serde_json::Value;

use crate::engine::{EngineOptions, SyncEngine};
use crate::model::{
    AudioFile, Auth, Cursor, Fields, LocalAction, LocalState, NewEntry, OutboxItem, Tag,
};
use crate::rules_tests::spec_file;
use crate::transport::{NetworkError, SyncRequest, SyncResponse, SyncTransport};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncVector {
    name: String,
    clock: String,
    mutation_ids: Vec<String>,
    initial: LocalState,
    steps: Vec<Step>,
}

/// What a step expects afterwards. Only the parts present are checked.
#[derive(Deserialize)]
struct Expect {
    auth: Option<Auth>,
    cursor: Option<Cursor>,
    /// Partial entries keyed by field name; the set of ids must match exactly.
    entries: Option<Vec<serde_json::Map<String, Value>>>,
    tags: Option<Vec<Tag>>,
    outbox: Option<Vec<OutboxItem>>,
    audio: Option<Vec<AudioFile>>,
}

#[derive(Deserialize, Clone)]
struct Reply {
    status: u16,
    body: Option<Value>,
}

#[derive(Deserialize, Clone)]
struct ServerRule {
    /// Method, a space, and the path without query.
    on: String,
    reply: Option<Reply>,
}

#[derive(Deserialize, Debug)]
struct ExpectedRequest {
    request: String,
    query: Option<BTreeMap<String, String>>,
    headers: Option<BTreeMap<String, String>>,
    body: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    action: String,
    expect: Option<Expect>,
    entry: Option<NewEntry>,
    id: Option<String>,
    user: Option<String>,
    fields: Option<Fields>,
    tags_add: Option<Vec<String>>,
    tags_remove: Option<Vec<String>>,
    tags_order: Option<Vec<String>>,
    entry_id: Option<String>,
    sha256: Option<String>,
    duration_ms: Option<i64>,
    server: Option<Vec<ServerRule>>,
    requests: Option<Vec<ExpectedRequest>>,
    /// Pairs of indexes into `requests`: the first must be sent before the second.
    before: Option<Vec<Vec<usize>>>,
}

const NETWORK: [&str; 4] = ["push", "pull", "uploadAudio", "sync"];

impl Step {
    fn local_action(&self) -> Result<LocalAction, String> {
        let missing = || format!("{} step without what it needs", self.action);
        let id = || self.id.clone().ok_or_else(missing);
        Ok(match self.action.as_str() {
            "createEntry" => LocalAction::CreateEntry(self.entry.clone().ok_or_else(missing)?),
            "editEntry" => LocalAction::EditEntry {
                id: id()?,
                fields: self.fields.clone().unwrap_or_default(),
                tags_add: self.tags_add.clone().unwrap_or_default(),
                tags_remove: self.tags_remove.clone().unwrap_or_default(),
                tags_order: self.tags_order.clone(),
            },
            "deleteEntry" => LocalAction::DeleteEntry { id: id()? },
            "restoreEntry" => LocalAction::RestoreEntry { id: id()? },
            "audioRecorded" => LocalAction::AudioRecorded {
                entry_id: self.entry_id.clone().ok_or_else(missing)?,
                sha256: self.sha256.clone().ok_or_else(missing)?,
                duration_ms: self.duration_ms.ok_or_else(missing)?,
            },
            "signIn" => LocalAction::SignIn {
                user: self.user.clone().ok_or_else(missing)?,
            },
            "resendRefused" => LocalAction::ResendRefused,
            other => return Err(format!("{other} is not a local action")),
        })
    }
}

const SET_KEYS: [&str; 1] = ["tagsRemove"];

/// Canonical form for comparison: the arrays that are sets sorted. (Object keys have no order here.)
fn canonical(value: &Value, key: Option<&str>) -> Value {
    match value {
        Value::Array(items) => {
            let mut items: Vec<Value> = items.iter().map(|v| canonical(v, None)).collect();
            if key.is_some_and(|k| SET_KEYS.contains(&k)) {
                items.sort_by(|a, b| a.as_str().unwrap_or("").cmp(b.as_str().unwrap_or("")));
            }
            Value::Array(items)
        }
        Value::Object(members) => Value::Object(
            members
                .iter()
                .map(|(k, v)| (k.clone(), canonical(v, Some(k))))
                .collect(),
        ),
        other => other.clone(),
    }
}

/// Outbox items compare equal when empty `fields` and tag lists are absent, and
/// `parked: false` and no `parked` mean the same.
fn normalized(item: &OutboxItem) -> OutboxItem {
    let tags = |names: &Option<Vec<String>>| names.clone().filter(|n| !n.is_empty());
    let mut removes = tags(&item.tags_remove);
    if let Some(names) = &mut removes {
        names.sort();
    }
    OutboxItem {
        mutation_id: item.mutation_id.clone(),
        op: item.op,
        entry_id: item.entry_id.clone(),
        fields: item.fields.clone().filter(|f| !f.is_empty()),
        tags_add: tags(&item.tags_add),
        tags_remove: removes,
        tags_order: tags(&item.tags_order),
        sent: item.sent,
        parked: (item.parked == Some(true)).then_some(true),
    }
}

/// Compares the engine's state with a step's expectation. One line per mismatch.
fn check_expect(actual: &LocalState, expect: &Expect) -> Vec<String> {
    let mut problems = Vec::new();
    if let Some(auth) = expect.auth.filter(|a| *a != actual.auth) {
        problems.push(format!("auth: expected {auth:?}, got {:?}", actual.auth));
    }
    if let Some(cursor) = expect.cursor.as_ref().filter(|c| **c != actual.cursor) {
        problems.push(format!(
            "cursor: expected {cursor:?}, got {:?}",
            actual.cursor
        ));
    }
    if let Some(entries) = &expect.entries {
        let mut want: Vec<&str> = entries
            .iter()
            .map(|e| e.get("id").and_then(Value::as_str).unwrap_or(""))
            .collect();
        want.sort();
        let mut got: Vec<&str> = actual.entries.iter().map(|e| e.id.as_str()).collect();
        got.sort();
        if want != got {
            problems.push(format!("entries: expected ids {want:?}, got {got:?}"));
        }
        for wanted in entries {
            let id = wanted.get("id").and_then(Value::as_str);
            let Some(entry) = actual.entries.iter().find(|e| Some(e.id.as_str()) == id) else {
                continue;
            };
            let got = serde_json::to_value(entry).expect("an entry is JSON");
            for (field, value) in wanted {
                let got_value = canonical(got.get(field).unwrap_or(&Value::Null), Some(field));
                let want_value = canonical(value, Some(field));
                if got_value != want_value {
                    problems.push(format!(
                        "entry {}.{field}: expected {want_value}, got {got_value}",
                        entry.id
                    ));
                }
            }
        }
    }
    if let Some(tags) = &expect.tags {
        let mut want = tags.clone();
        want.sort_by(|a, b| a.name.cmp(&b.name));
        let mut got = actual.tags.clone();
        got.sort_by(|a, b| a.name.cmp(&b.name));
        if want != got {
            problems.push(format!("tags: expected {want:?}, got {got:?}"));
        }
    }
    if let Some(outbox) = &expect.outbox {
        let want: Vec<OutboxItem> = outbox.iter().map(normalized).collect();
        let got: Vec<OutboxItem> = actual.outbox.iter().map(normalized).collect();
        if want != got {
            problems.push(format!("outbox: expected {want:?}, got {got:?}"));
        }
    }
    if let Some(audio) = &expect.audio {
        let mut want = audio.clone();
        want.sort_by(|a, b| a.entry_id.cmp(&b.entry_id));
        let mut got = actual.audio.clone();
        got.sort_by(|a, b| a.entry_id.cmp(&b.entry_id));
        if want != got {
            problems.push(format!("audio: expected {want:?}, got {got:?}"));
        }
    }
    problems
}

/// The server for one network step: answers from its rules and records what was sent.
#[derive(Default)]
struct ScriptedServer {
    rules: Vec<ServerRule>,
    state: Mutex<(Vec<bool>, Vec<SyncRequest>, Vec<String>)>,
}

impl ScriptedServer {
    fn new(rules: Vec<ServerRule>) -> Self {
        let used = vec![false; rules.len()];
        Self {
            rules,
            state: Mutex::new((used, Vec::new(), Vec::new())),
        }
    }

    fn answer(&self, request: &SyncRequest) -> Result<SyncResponse, NetworkError> {
        let mut state = self.state.lock().unwrap();
        state.1.push(request.clone());
        let line = request.line();
        let Some(index) = (0..self.rules.len()).find(|&i| !state.0[i] && self.rules[i].on == line)
        else {
            state.2.push(format!("unexpected request: {line}"));
            return Err(NetworkError);
        };
        state.0[index] = true;
        let reply = self.rules[index].reply.clone().ok_or(NetworkError)?;
        Ok(SyncResponse {
            status: reply.status,
            body: reply.body,
        })
    }

    fn sent(&self) -> Vec<SyncRequest> {
        self.state.lock().unwrap().1.clone()
    }

    fn problems(&self) -> Vec<String> {
        self.state.lock().unwrap().2.clone()
    }

    /// Rules the engine never triggered: the vector expected a request that was not sent.
    fn unused_rules(&self) -> Vec<String> {
        let state = self.state.lock().unwrap();
        (0..self.rules.len())
            .filter(|&i| !state.0[i])
            .map(|i| self.rules[i].on.clone())
            .collect()
    }
}

/// Hands the engine's requests to the server of the step that is running.
struct Relay(Arc<Mutex<Arc<ScriptedServer>>>);

impl SyncTransport for Relay {
    fn send(&self, request: &SyncRequest) -> Result<SyncResponse, NetworkError> {
        let server = self.0.lock().unwrap().clone();
        server.answer(request)
    }
}

fn matches(sent: &SyncRequest, want: &ExpectedRequest) -> bool {
    if sent.line() != want.request
        || sent.query != want.query.clone().unwrap_or_default()
        || sent.body.as_ref().map(|b| canonical(b, None))
            != want.body.as_ref().map(|b| canonical(b, None))
    {
        return false;
    }
    let headers: BTreeMap<String, &String> = sent
        .headers
        .iter()
        .map(|(k, v)| (k.to_lowercase(), v))
        .collect();
    want.headers
        .iter()
        .flatten()
        .all(|(k, v)| headers.get(&k.to_lowercase()) == Some(&v))
}

/// Checks the requests sent in one step: exactly the expected ones, in any order except where
/// `before` pairs demand one. One line per mismatch.
fn check_requests(
    sent: &[SyncRequest],
    expected: &[ExpectedRequest],
    before: &[Vec<usize>],
) -> Vec<String> {
    let mut problems = Vec::new();
    // position[i] = index in `sent` of expected request i. Found by backtracking, so an
    // expected request that lists fewer headers cannot steal the match of a stricter one.
    fn assign(
        index: usize,
        taken: &mut BTreeSet<usize>,
        sent: &[SyncRequest],
        expected: &[ExpectedRequest],
    ) -> Option<Vec<usize>> {
        if index == expected.len() {
            return Some(Vec::new());
        }
        for candidate in 0..sent.len() {
            if taken.contains(&candidate) || !matches(&sent[candidate], &expected[index]) {
                continue;
            }
            taken.insert(candidate);
            if let Some(mut rest) = assign(index + 1, taken, sent, expected) {
                rest.insert(0, candidate);
                return Some(rest);
            }
            taken.remove(&candidate);
        }
        None
    }
    let positions: Vec<Option<usize>> = match assign(0, &mut BTreeSet::new(), sent, expected) {
        Some(found) => found.into_iter().map(Some).collect(),
        None => {
            // No complete assignment: a greedy one, so the report names what is missing.
            let mut taken = HashSet::new();
            expected
                .iter()
                .map(|want| {
                    let found =
                        (0..sent.len()).find(|i| !taken.contains(i) && matches(&sent[*i], want));
                    match found {
                        Some(i) => {
                            taken.insert(i);
                        }
                        None => problems.push(format!("request not sent: {want:?}")),
                    }
                    found
                })
                .collect()
        }
    };
    for (index, request) in sent.iter().enumerate() {
        if !positions.contains(&Some(index)) {
            problems.push(format!("request not expected: {request:?}"));
        }
    }
    for pair in before.iter().filter(|p| p.len() == 2) {
        if let (Some(Some(first)), Some(Some(second))) =
            (positions.get(pair[0]), positions.get(pair[1]))
            && first >= second
        {
            problems.push(format!(
                "order: request {} must be sent before request {}",
                pair[0], pair[1]
            ));
        }
    }
    problems
}

/// Runs every step of a vector against a new engine with one in-memory database per user,
/// as on a device. Returns the mismatches of the first step that has any.
fn run_vector(vector: SyncVector) -> Vec<String> {
    let current = Arc::new(Mutex::new(Arc::new(ScriptedServer::default())));
    let ids = Arc::new(Mutex::new((vector.mutation_ids.clone(), false)));
    let ids_for_engine = ids.clone();
    let clock = vector.clock.clone();
    let engine = SyncEngine::new(EngineOptions {
        transport: Box::new(Relay(current.clone())),
        open_store: Box::new(|_| Connection::open_in_memory()),
        next_mutation_id: Box::new(move || {
            let mut ids = ids_for_engine.lock().unwrap();
            if ids.0.is_empty() {
                ids.1 = true;
                "none-left".into()
            } else {
                ids.0.remove(0)
            }
        }),
        now: Box::new(move || clock.clone()),
        on_entry_purged: None,
        on_change: None,
    });
    engine
        .load(&vector.initial)
        .expect("the initial state loads");

    for (index, step) in vector.steps.iter().enumerate() {
        let mut problems = Vec::new();
        let server = Arc::new(ScriptedServer::new(step.server.clone().unwrap_or_default()));
        *current.lock().unwrap() = server.clone();
        if NETWORK.contains(&step.action.as_str()) {
            let result = match step.action.as_str() {
                "push" => engine.push(),
                "pull" => engine.pull(),
                "uploadAudio" => engine.upload_audio(),
                _ => engine.sync(),
            };
            // Engines return normally on failed or refused requests; an error is an engine bug.
            if let Err(error) = result {
                problems.push(format!("{} failed: {error}", step.action));
            }
            problems.extend(server.problems());
            problems.extend(
                server
                    .unused_rules()
                    .into_iter()
                    .map(|on| format!("scripted reply never requested: {on}")),
            );
            problems.extend(check_requests(
                &server.sent(),
                step.requests.as_deref().unwrap_or_default(),
                step.before.as_deref().unwrap_or_default(),
            ));
        } else {
            match step.local_action() {
                Ok(action) => {
                    if let Err(error) = engine.apply(action) {
                        problems.push(format!("{} failed: {error}", step.action));
                    }
                }
                Err(error) => problems.push(error),
            }
            problems.extend(server.problems());
        }
        if ids.lock().unwrap().1 {
            problems.push("the engine asked for more mutation ids than the vector provides".into());
        }
        if let Some(expect) = &step.expect {
            let state = engine.snapshot().expect("the state can be read");
            problems.extend(check_expect(&state, expect));
        }
        if !problems.is_empty() {
            return problems
                .into_iter()
                .map(|p| format!("{}, step {index}: {p}", vector.name))
                .collect();
        }
    }
    Vec::new()
}

fn vector_names() -> Vec<String> {
    let folder = spec_file("sync/vectors");
    let mut names: Vec<String> = std::fs::read_dir(folder)
        .expect("the vectors folder is readable")
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
        .collect();
    names.sort();
    names
}

#[test]
fn the_vectors_are_exactly_the_ones_the_index_lists() {
    #[derive(Deserialize)]
    struct Index {
        vectors: Vec<String>,
    }
    let text = std::fs::read_to_string(spec_file("sync/vectors.index.json")).unwrap();
    let index: Index = serde_json::from_str(&text).unwrap();
    let listed: BTreeSet<String> = index.vectors.into_iter().collect();
    let found: BTreeSet<String> = vector_names().into_iter().collect();
    assert_eq!(found, listed);
}

#[test]
fn the_engine_conforms_to_every_vector() {
    let names = vector_names();
    assert!(!names.is_empty());
    let mut problems = Vec::new();
    for name in &names {
        let text =
            std::fs::read_to_string(spec_file(&format!("sync/vectors/{name}.json"))).unwrap();
        let vector: SyncVector =
            serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(&vector.name, name, "a vector is named after its file");
        for step in vector
            .steps
            .iter()
            .filter(|s| NETWORK.contains(&s.action.as_str()))
        {
            assert!(
                step.server.is_some() && step.requests.is_some(),
                "network step without server script in {name}"
            );
        }
        problems.extend(run_vector(vector));
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}
