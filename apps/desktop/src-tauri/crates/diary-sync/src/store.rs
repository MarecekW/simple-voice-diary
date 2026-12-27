//! The local database of one user on one server: the same tables and statements as the phone's
//! (packages/core/src/sync/store.ts). A `Store` lives for one transaction: the engine wraps each
//! logical change in one and makes a `Store` inside it.
use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::Value;

use crate::SyncError;
use crate::model::{
    AudioFile, AudioState, AudioStatus, Auth, Cursor, Entry, Fields, LocalState, NewEntry,
    Operation, OutboxItem, ServerAudio, Tag, UserSettings,
};
use crate::rules::{normalize_tag_name, tag_display_name};

/// The schema, one step per release that changed it. A step that has shipped is never edited
/// or removed: a device may come from any older version, and its unsent work must survive.
const MIGRATIONS: &[&str] = &[
    // entries.extra: server-only snapshot fields (local date, duration, size, hash, loudness,
    //   timestamps) as JSON. entries.capture: 'recording' while a capture is in progress (the
    //   crash marker), else 'saved'. outbox.deleted_at: for a delete, the local deletion time,
    //   re-applied when a pull brings the entry back live.
    "create table entries (
        id text primary key,
        pinned_at text not null, pinned_tz text not null,
        recorded_at text not null, recorded_tz text not null,
        title text, note text, deleted_at text,
        audio_status text not null, version integer not null,
        extra text not null default '{}',
        capture text not null default 'saved'
      );
      create table entry_tags (entry_id text not null, name text not null, primary key (entry_id, name));
      create table tags (name text primary key, display_name text not null, color text);
      create table outbox (
        seq integer primary key autoincrement,
        mutation_id text not null unique,
        op text not null, entry_id text not null,
        fields text, tags_add text, tags_remove text,
        sent integer not null default 0, parked integer not null default 0,
        deleted_at text
      );
      create index outbox_entry on outbox (entry_id, seq);
      create table audio (
        entry_id text primary key, sha256 text not null, duration_ms integer not null, state text not null
      );
      create table kv (key text primary key, value text not null);",
    // The order of an entry's tags. An app without it may already have read past an order given
    // on another device, so all is read once more: a cursor without an epoch is answered with a
    // resync, which also sends again what the server turns out not to have.
    r#"alter table entry_tags add column position integer not null default 0;
      alter table outbox add column tags_order text;
      update kv set value = '{"since":1,"epoch":null}'
        where key = 'cursor' and json_extract(value, '$.since') > 0;"#,
];

/// Brings a database to the newest schema, one step at a time from wherever it stands.
pub fn migrate(connection: &mut Connection) -> rusqlite::Result<()> {
    let done: i64 = connection.query_row("pragma user_version", [], |row| row.get(0))?;
    for (index, step) in (0_i64..).zip(MIGRATIONS).skip(done as usize) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(step)?;
        transaction.pragma_update(None, "user_version", index + 1)?;
        transaction.commit()?;
    }
    Ok(())
}

/// The columns of an entry that change after it exists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Column {
    PinnedAt,
    PinnedTz,
    Title,
    Note,
    DeletedAt,
    AudioStatus,
    Version,
}

impl Column {
    fn name(self) -> &'static str {
        match self {
            Self::PinnedAt => "pinned_at",
            Self::PinnedTz => "pinned_tz",
            Self::Title => "title",
            Self::Note => "note",
            Self::DeletedAt => "deleted_at",
            Self::AudioStatus => "audio_status",
            Self::Version => "version",
        }
    }
}

/// Fields a client may change after an entry exists. recordedAt/recordedTz are set once.
fn editable(field: &str) -> Option<Column> {
    Some(match field {
        "pinnedAt" => Column::PinnedAt,
        "pinnedTz" => Column::PinnedTz,
        "title" => Column::Title,
        "note" => Column::Note,
        _ => return None,
    })
}

/// An outbox item with what only the engine needs to know about it.
#[derive(Debug, Clone)]
pub(crate) struct OutboxRow {
    pub seq: i64,
    pub item: OutboxItem,
    /// For a delete: the local deletion time, re-applied when a pull brings the entry back live.
    pub deleted_at: Option<String>,
}

/// An outbox row as stored, before its JSON columns are read.
struct RawOutbox {
    seq: i64,
    mutation_id: String,
    op: String,
    entry_id: String,
    fields: Option<String>,
    tags_add: Option<String>,
    tags_remove: Option<String>,
    tags_order: Option<String>,
    sent: bool,
    parked: bool,
    deleted_at: Option<String>,
}

/// What one change of a page did, as far as the engine has to know.
pub(crate) enum Applied {
    Upserted(String),
    Purged(String),
    Other,
}

fn malformed(what: impl Into<String>) -> SyncError {
    SyncError::Malformed(what.into())
}

fn to_text<T: serde::Serialize + ?Sized>(value: &T) -> Result<String, SyncError> {
    serde_json::to_string(value).map_err(|e| malformed(e.to_string()))
}

fn from_text<T: serde::de::DeserializeOwned>(text: &str) -> Result<T, SyncError> {
    serde_json::from_str(text).map_err(|e| malformed(e.to_string()))
}

/// The fields of a `put` that creates an entry.
pub(crate) fn creation_fields(entry: &Entry) -> Fields {
    let mut fields = Fields::new();
    fields.insert("pinnedAt".into(), entry.pinned_at.clone().into());
    fields.insert("pinnedTz".into(), entry.pinned_tz.clone().into());
    fields.insert("recordedAt".into(), entry.recorded_at.clone().into());
    fields.insert("recordedTz".into(), entry.recorded_tz.clone().into());
    if let Some(title) = &entry.title {
        fields.insert("title".into(), title.clone().into());
    }
    if let Some(note) = &entry.note {
        fields.insert("note".into(), note.clone().into());
    }
    fields
}

pub(crate) struct Store<'a> {
    pub db: &'a Connection,
}

impl Store<'_> {
    // Key/value: auth state, the sync cursor, the settings

    pub fn kv(&self, key: &str) -> Result<Option<String>, SyncError> {
        Ok(self
            .db
            .query_row("select value from kv where key = ?", [key], |r| r.get(0))
            .optional()?)
    }

    pub fn set_kv(&self, key: &str, value: &str) -> Result<(), SyncError> {
        self.db.execute(
            "insert into kv (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
            [key, value],
        )?;
        Ok(())
    }

    pub fn auth(&self) -> Result<Auth, SyncError> {
        Ok(self
            .kv("auth")?
            .and_then(|a| Auth::parse(&a))
            .unwrap_or(Auth::SignedIn))
    }

    pub fn set_auth(&self, auth: Auth) -> Result<(), SyncError> {
        self.set_kv("auth", auth.as_str())
    }

    pub fn cursor(&self) -> Result<Cursor, SyncError> {
        match self.kv("cursor")? {
            Some(text) => from_text(&text),
            None => Ok(Cursor {
                since: 0,
                epoch: None,
            }),
        }
    }

    pub fn set_cursor(&self, cursor: &Cursor) -> Result<(), SyncError> {
        self.set_kv("cursor", &to_text(cursor)?)
    }

    /// The user's settings as last pulled from the server; None before the first pull.
    pub fn settings(&self) -> Result<Option<UserSettings>, SyncError> {
        let Some(raw) = self.kv("settings")? else {
            return Ok(None);
        };
        let stored: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        Ok(Some(UserSettings::from_json(
            stored.get("settings").unwrap_or(&Value::Null),
        )))
    }

    // Entries

    fn to_entry(row: &Row, tags: Vec<String>) -> rusqlite::Result<Entry> {
        let status: String = row.get("audio_status")?;
        let audio_status = AudioStatus::parse(&status).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                0,
                rusqlite::types::Type::Text,
                format!("audio status {status}").into(),
            )
        })?;
        Ok(Entry {
            id: row.get("id")?,
            pinned_at: row.get("pinned_at")?,
            pinned_tz: row.get("pinned_tz")?,
            recorded_at: row.get("recorded_at")?,
            recorded_tz: row.get("recorded_tz")?,
            title: row.get("title")?,
            note: row.get("note")?,
            tags,
            deleted_at: row.get("deleted_at")?,
            audio_status,
            version: row.get("version")?,
        })
    }

    pub fn entry(&self, id: &str) -> Result<Option<Entry>, SyncError> {
        let tags = self.entry_tags(id)?;
        Ok(self
            .db
            .query_row("select * from entries where id = ?", [id], |row| {
                Self::to_entry(row, tags)
            })
            .optional()?)
    }

    pub fn entries(&self) -> Result<Vec<Entry>, SyncError> {
        // All tags in one query, not one query per entry.
        let mut tags: HashMap<String, Vec<String>> = HashMap::new();
        let mut statement = self
            .db
            .prepare("select entry_id, name from entry_tags order by position, name")?;
        let rows = statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?)))?;
        for row in rows {
            let (id, name) = row?;
            tags.entry(id).or_default().push(name);
        }
        let mut statement = self.db.prepare("select * from entries order by id")?;
        let rows = statement.query_map([], |row| {
            let id: String = row.get("id")?;
            Self::to_entry(row, tags.remove(&id).unwrap_or_default())
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Inserts or replaces an entry. `extra` holds the server-only fields of a snapshot.
    pub fn put_entry(&self, entry: &Entry, extra: &Fields) -> Result<(), SyncError> {
        self.db.execute(
            "insert into entries
               (id, pinned_at, pinned_tz, recorded_at, recorded_tz, title, note, deleted_at, audio_status, version, extra)
             values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             on conflict (id) do update set pinned_at = excluded.pinned_at, pinned_tz = excluded.pinned_tz,
               recorded_at = excluded.recorded_at, recorded_tz = excluded.recorded_tz, title = excluded.title,
               note = excluded.note, deleted_at = excluded.deleted_at, audio_status = excluded.audio_status,
               version = excluded.version, extra = excluded.extra",
            params![
                entry.id,
                entry.pinned_at,
                entry.pinned_tz,
                entry.recorded_at,
                entry.recorded_tz,
                entry.title,
                entry.note,
                entry.deleted_at,
                entry.audio_status.as_str(),
                entry.version,
                to_text(extra)?,
            ],
        )?;
        self.set_entry_tags(&entry.id, &entry.tags)
    }

    /// Inserts or replaces an entry from the server's snapshot of it. Returns the entry's id.
    pub fn put_entry_snapshot(&self, snapshot: &Fields) -> Result<String, SyncError> {
        let text = |key: &str| -> Result<String, SyncError> {
            snapshot
                .get(key)
                .and_then(Value::as_str)
                .map(str::to_string)
                .ok_or_else(|| malformed(format!("entry snapshot: {key}")))
        };
        let optional = |key: &str| {
            snapshot
                .get(key)
                .and_then(Value::as_str)
                .map(str::to_string)
        };
        let audio_status = AudioStatus::parse(&text("audioStatus")?)
            .ok_or_else(|| malformed("entry snapshot: audioStatus"))?;
        let version = snapshot
            .get("version")
            .and_then(Value::as_f64)
            .ok_or_else(|| malformed("entry snapshot: version"))?;
        let entry = Entry {
            id: text("id")?,
            pinned_at: text("pinnedAt")?,
            pinned_tz: text("pinnedTz")?,
            recorded_at: text("recordedAt")?,
            recorded_tz: text("recordedTz")?,
            title: optional("title"),
            note: optional("note"),
            tags: snapshot
                .get("tags")
                .and_then(Value::as_array)
                .map(|tags| {
                    tags.iter()
                        .filter_map(|t| t.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default(),
            deleted_at: optional("deletedAt"),
            audio_status,
            version: version as i64,
        };
        const EXTRA: [&str; 7] = [
            "pinnedLocalDate",
            "audioDurationMs",
            "audioSize",
            "audioSha256",
            "audioLoudnessLufs",
            "createdAt",
            "updatedAt",
        ];
        let extra: Fields = snapshot
            .iter()
            .filter(|(key, _)| EXTRA.contains(&key.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        self.put_entry(&entry, &extra)?;
        Ok(entry.id)
    }

    pub fn update_entry(
        &self,
        id: &str,
        set: &[(Column, Option<rusqlite::types::Value>)],
    ) -> Result<(), SyncError> {
        if set.is_empty() {
            return Ok(());
        }
        let assignments: Vec<String> = set
            .iter()
            .map(|(column, _)| format!("{} = ?", column.name()))
            .collect();
        let mut values: Vec<rusqlite::types::Value> = set
            .iter()
            .map(|(_, v)| v.clone().unwrap_or(rusqlite::types::Value::Null))
            .collect();
        values.push(id.to_string().into());
        self.db.execute(
            &format!("update entries set {} where id = ?", assignments.join(", ")),
            rusqlite::params_from_iter(values),
        )?;
        Ok(())
    }

    fn set_deleted_at(&self, id: &str, at: Option<&str>) -> Result<(), SyncError> {
        self.update_entry(id, &[(Column::DeletedAt, at.map(|a| a.to_string().into()))])
    }

    /// Removes an entry and everything that hangs on it. Only a purge from the server calls this.
    pub fn delete_entry(&self, id: &str) -> Result<(), SyncError> {
        for table in ["entry_tags", "outbox", "audio"] {
            self.db
                .execute(&format!("delete from {table} where entry_id = ?"), [id])?;
        }
        self.db.execute("delete from entries where id = ?", [id])?;
        Ok(())
    }

    pub fn entry_tags(&self, id: &str) -> Result<Vec<String>, SyncError> {
        let mut statement = self
            .db
            .prepare("select name from entry_tags where entry_id = ? order by position, name")?;
        let rows = statement.query_map([id], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    fn set_entry_tags(&self, id: &str, names: &[String]) -> Result<(), SyncError> {
        self.db
            .execute("delete from entry_tags where entry_id = ?", [id])?;
        for name in names {
            self.add_entry_tag(id, name)?;
        }
        Ok(())
    }

    /// Puts a tag at the end of the entry's; one it has keeps its place.
    pub fn add_entry_tag(&self, id: &str, name: &str) -> Result<(), SyncError> {
        self.db.execute(
            "insert or ignore into entry_tags (entry_id, name, position)
             values (?1, ?2, (select coalesce(max(position) + 1, 0) from entry_tags where entry_id = ?1))",
            [id, name],
        )?;
        Ok(())
    }

    /// Puts the tags in `order` first and the entry's others after them as they stood; tells
    /// whether that changed anything.
    fn order_entry_tags(&self, id: &str, order: &[String]) -> Result<bool, SyncError> {
        let now = self.entry_tags(id)?;
        let mut next: Vec<String> = Vec::with_capacity(now.len());
        for name in order.iter().filter(|n| now.contains(n)).chain(&now) {
            if !next.contains(name) {
                next.push(name.clone());
            }
        }
        if next == now {
            return Ok(false);
        }
        self.set_entry_tags(id, &next)?;
        Ok(true)
    }

    pub fn remove_entry_tag(&self, id: &str, name: &str) -> Result<(), SyncError> {
        self.db.execute(
            "delete from entry_tags where entry_id = ? and name = ?",
            [id, name],
        )?;
        Ok(())
    }

    // Tags

    pub fn tags(&self) -> Result<Vec<Tag>, SyncError> {
        let mut statement = self.db.prepare("select * from tags order by name")?;
        let rows = statement.query_map([], |r| {
            Ok(Tag {
                name: r.get("name")?,
                display_name: r.get("display_name")?,
                color: r.get("color")?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn tag(&self, name: &str) -> Result<Option<Tag>, SyncError> {
        self.db
            .query_row(
                "select name, display_name, color from tags where name = ?",
                [name],
                |row| {
                    Ok(Tag {
                        name: row.get(0)?,
                        display_name: row.get(1)?,
                        color: row.get(2)?,
                    })
                },
            )
            .optional()
            .map_err(SyncError::from)
    }

    pub fn put_tag(&self, tag: &Tag) -> Result<(), SyncError> {
        self.db.execute(
            "insert into tags (name, display_name, color) values (?, ?, ?)
             on conflict (name) do update set display_name = excluded.display_name, color = excluded.color",
            params![tag.name, tag.display_name, tag.color],
        )?;
        Ok(())
    }

    pub fn delete_tag(&self, name: &str) -> Result<(), SyncError> {
        self.db.execute("delete from tags where name = ?", [name])?;
        Ok(())
    }

    // Outbox

    fn outbox_where(
        &self,
        filter: &str,
        args: &[&dyn rusqlite::ToSql],
    ) -> Result<Vec<OutboxRow>, SyncError> {
        let mut statement = self
            .db
            .prepare(&format!("select * from outbox {filter} order by seq"))?;
        let raw = statement
            .query_map(args, |row| {
                Ok(RawOutbox {
                    seq: row.get("seq")?,
                    mutation_id: row.get("mutation_id")?,
                    op: row.get("op")?,
                    entry_id: row.get("entry_id")?,
                    fields: row.get("fields")?,
                    tags_add: row.get("tags_add")?,
                    tags_remove: row.get("tags_remove")?,
                    tags_order: row.get("tags_order")?,
                    sent: row.get("sent")?,
                    parked: row.get("parked")?,
                    deleted_at: row.get("deleted_at")?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        raw.into_iter()
            .map(|raw| {
                let op = Operation::parse(&raw.op).ok_or_else(|| {
                    malformed(format!("operation of outbox item {}", raw.mutation_id))
                })?;
                Ok(OutboxRow {
                    seq: raw.seq,
                    item: OutboxItem {
                        mutation_id: raw.mutation_id,
                        op,
                        entry_id: raw.entry_id,
                        fields: raw.fields.map(|t| from_text(&t)).transpose()?,
                        tags_add: raw.tags_add.map(|t| from_text(&t)).transpose()?,
                        tags_remove: raw.tags_remove.map(|t| from_text(&t)).transpose()?,
                        tags_order: raw.tags_order.map(|t| from_text(&t)).transpose()?,
                        sent: raw.sent,
                        parked: raw.parked.then_some(true),
                    },
                    deleted_at: raw.deleted_at,
                })
            })
            .collect()
    }

    pub fn outbox(&self) -> Result<Vec<OutboxRow>, SyncError> {
        self.outbox_where("", &[])
    }

    pub fn outbox_for(&self, entry_id: &str) -> Result<Vec<OutboxRow>, SyncError> {
        self.outbox_where("where entry_id = ?", &[&entry_id])
    }

    pub fn outbox_row(&self, seq: i64) -> Result<Option<OutboxRow>, SyncError> {
        Ok(self.outbox_where("where seq = ?", &[&seq])?.pop())
    }

    pub fn add_outbox(&self, item: &OutboxItem, deleted_at: Option<&str>) -> Result<(), SyncError> {
        self.db.execute(
            "insert into outbox (mutation_id, op, entry_id, fields, tags_add, tags_remove, tags_order, sent, parked, deleted_at)
             values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                item.mutation_id,
                item.op.as_str(),
                item.entry_id,
                json_or_null_map(item.fields.as_ref())?,
                json_or_null_list(item.tags_add.as_deref())?,
                json_or_null_list(item.tags_remove.as_deref())?,
                json_or_null_list(item.tags_order.as_deref())?,
                item.sent,
                item.parked == Some(true),
                deleted_at,
            ],
        )?;
        Ok(())
    }

    pub fn update_outbox_content(
        &self,
        seq: i64,
        fields: &Fields,
        tags_add: &[String],
        tags_remove: &[String],
        tags_order: Option<&[String]>,
    ) -> Result<(), SyncError> {
        self.db.execute(
            "update outbox set fields = ?, tags_add = ?, tags_remove = ?, tags_order = ? where seq = ?",
            params![
                json_or_null_map(Some(fields))?,
                json_or_null_list(Some(tags_add))?,
                json_or_null_list(Some(tags_remove))?,
                json_or_null_list(tags_order)?,
                seq
            ],
        )?;
        Ok(())
    }

    pub fn mark_sent(&self, seq: i64) -> Result<(), SyncError> {
        self.db
            .execute("update outbox set sent = 1 where seq = ?", [seq])?;
        Ok(())
    }

    pub fn park(&self, seq: i64) -> Result<(), SyncError> {
        self.db
            .execute("update outbox set parked = 1 where seq = ?", [seq])?;
        Ok(())
    }

    pub fn remove_outbox(&self, seq: i64) -> Result<(), SyncError> {
        self.db.execute("delete from outbox where seq = ?", [seq])?;
        Ok(())
    }

    // Audio files

    pub fn audio(&self) -> Result<Vec<AudioFile>, SyncError> {
        let mut statement = self.db.prepare("select * from audio order by entry_id")?;
        let raw = statement
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>("entry_id")?,
                    r.get::<_, String>("sha256")?,
                    r.get::<_, i64>("duration_ms")?,
                    r.get::<_, String>("state")?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        raw.into_iter()
            .map(|(entry_id, sha256, duration_ms, state)| {
                let state = AudioState::parse(&state)
                    .ok_or_else(|| malformed(format!("state of audio {entry_id}")))?;
                Ok(AudioFile {
                    entry_id,
                    sha256,
                    duration_ms,
                    state,
                })
            })
            .collect()
    }

    pub fn put_audio(&self, audio: &AudioFile) -> Result<(), SyncError> {
        self.db.execute(
            "insert into audio (entry_id, sha256, duration_ms, state) values (?, ?, ?, ?)
             on conflict (entry_id) do update
               set sha256 = excluded.sha256, duration_ms = excluded.duration_ms, state = excluded.state",
            params![
                audio.entry_id,
                audio.sha256,
                audio.duration_ms,
                audio.state.as_str()
            ],
        )?;
        Ok(())
    }

    pub fn set_audio_state(&self, entry_id: &str, state: AudioState) -> Result<(), SyncError> {
        self.db.execute(
            "update audio set state = ? where entry_id = ?",
            [state.as_str(), entry_id],
        )?;
        Ok(())
    }

    /// What the server measured of each entry's stored audio: its length and loudness. Kept
    /// beside the snapshot, not in it: the snapshot is what the sync vectors compare.
    pub fn server_audio(&self) -> Result<BTreeMap<String, ServerAudio>, SyncError> {
        // Only these values are read, by the database, so no row's JSON is parsed here.
        let mut statement = self.db.prepare(
            "select id, json_extract(extra, '$.audioDurationMs') as duration,
                    json_extract(extra, '$.audioLoudnessLufs') as loudness,
                    json_extract(extra, '$.audioSize') as size
               from entries where json_extract(extra, '$.audioDurationMs') is not null",
        )?;
        let rows = statement.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<f64>>(1)?,
                r.get::<_, Option<f64>>(2)?,
                r.get::<_, Option<f64>>(3)?,
            ))
        })?;
        let mut measured = BTreeMap::new();
        for row in rows {
            let (id, duration, loudness, size) = row?;
            let Some(duration) = duration else { continue };
            measured.insert(
                id,
                ServerAudio {
                    duration_ms: duration as i64,
                    loudness_lufs: loudness,
                    size_bytes: size.map(|s| s as i64),
                },
            );
        }
        Ok(measured)
    }

    // Whole state

    pub fn replace_all(&self, state: &LocalState) -> Result<(), SyncError> {
        for table in ["entries", "entry_tags", "tags", "outbox", "audio", "kv"] {
            self.db.execute(&format!("delete from {table}"), [])?;
        }
        self.set_auth(state.auth)?;
        self.set_cursor(&state.cursor)?;
        for entry in &state.entries {
            self.put_entry(entry, &Fields::new())?;
        }
        for tag in &state.tags {
            self.put_tag(tag)?;
        }
        for item in &state.outbox {
            self.add_outbox(item, None)?;
        }
        for audio in &state.audio {
            self.put_audio(audio)?;
        }
        Ok(())
    }

    pub fn snapshot(&self, user: &str) -> Result<LocalState, SyncError> {
        Ok(LocalState {
            user: user.to_string(),
            auth: self.auth()?,
            cursor: self.cursor()?,
            entries: self.entries()?,
            tags: self.tags()?,
            outbox: self.outbox()?.into_iter().map(|r| r.item).collect(),
            audio: self.audio()?,
        })
    }

    // Local changes. Each runs inside the one transaction of its change.

    pub fn add_put(
        &self,
        entry_id: &str,
        mutation_id: String,
        fields: Fields,
        tags_add: Vec<String>,
        tags_remove: Vec<String>,
        tags_order: Option<Vec<String>>,
    ) -> Result<(), SyncError> {
        self.add_outbox(
            &OutboxItem {
                mutation_id,
                op: Operation::Put,
                entry_id: entry_id.to_string(),
                fields: Some(fields),
                tags_add: Some(tags_add),
                tags_remove: Some(tags_remove),
                tags_order,
                sent: false,
                parked: None,
            },
            None,
        )
    }

    pub fn create(&self, new: &NewEntry, mutation_id: String) -> Result<(), SyncError> {
        let entry = Entry {
            id: new.id.clone(),
            pinned_at: new.pinned_at.clone(),
            pinned_tz: new.pinned_tz.clone(),
            recorded_at: new.recorded_at.clone(),
            recorded_tz: new.recorded_tz.clone(),
            title: new.title.clone(),
            note: new.note.clone(),
            tags: Vec::new(),
            deleted_at: None,
            audio_status: AudioStatus::AwaitingUpload,
            version: 0,
        };
        self.put_entry(&entry, &Fields::new())?;
        let tags_add = self.add_tags(&new.id, new.tags.as_deref().unwrap_or_default())?;
        self.add_put(
            &new.id,
            mutation_id,
            creation_fields(&entry),
            tags_add,
            Vec::new(),
            None,
        )
    }

    pub fn edit(
        &self,
        id: &str,
        fields: &Fields,
        tags_add: &[String],
        tags_remove: &[String],
        tags_order: Option<&[String]>,
        next_mutation_id: &mut dyn FnMut() -> String,
    ) -> Result<(), SyncError> {
        let changed: Fields = fields
            .iter()
            .filter(|(key, _)| editable(key).is_some())
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        self.apply_fields(id, &changed)?;
        let added = self.add_tags(id, tags_add)?;
        let removed: Vec<String> = tags_remove.iter().map(|t| normalize_tag_name(t)).collect();
        for name in &removed {
            self.remove_entry_tag(id, name)?;
        }
        let reordered = match tags_order {
            Some(order) => {
                let order: Vec<String> = order.iter().map(|t| normalize_tag_name(t)).collect();
                self.order_entry_tags(id, &order)?
            }
            None => false,
        };

        let target = self.open_item(id)?.filter(|t| t.item.op == Operation::Put);
        // Last operation on a tag wins: an add followed by a remove stays a remove.
        let mut adds = target
            .as_ref()
            .and_then(|t| t.item.tags_add.clone())
            .unwrap_or_default();
        let mut removes = target
            .as_ref()
            .and_then(|t| t.item.tags_remove.clone())
            .unwrap_or_default();
        // A tag taken off and put back stands last here, but would keep its place on the server:
        // the order goes with it. And an order that waits is kept as it is seen now, or it would
        // put a tag added since where an older one of that name stood.
        let send_order = reordered
            || target.as_ref().is_some_and(|t| t.item.tags_order.is_some())
            || added
                .iter()
                .any(|raw| removes.contains(&normalize_tag_name(raw)));
        let order = if send_order {
            Some(self.entry_tags(id)?)
        } else {
            None
        };
        for raw in &added {
            let name = normalize_tag_name(raw);
            match adds.iter().position(|a| normalize_tag_name(a) == name) {
                Some(index) => adds[index] = raw.clone(),
                None => adds.push(raw.clone()),
            }
            removes.retain(|r| *r != name);
        }
        for name in &removed {
            adds.retain(|a| normalize_tag_name(a) != *name);
            if !removes.contains(name) {
                removes.push(name.clone());
            }
        }
        let mut merged = target
            .as_ref()
            .and_then(|t| t.item.fields.clone())
            .unwrap_or_default();
        merged.extend(changed);
        if let Some(target) = target {
            self.update_outbox_content(target.seq, &merged, &adds, &removes, order.as_deref())
        } else if !merged.is_empty() || !adds.is_empty() || !removes.is_empty() || send_order {
            self.add_put(id, next_mutation_id(), merged, adds, removes, order)
        } else {
            Ok(())
        }
    }

    /// Deletes the entry at `deleted_at`, or restores it when that is None.
    pub fn set_deleted(
        &self,
        id: &str,
        deleted_at: Option<&str>,
        next_mutation_id: &mut dyn FnMut() -> String,
    ) -> Result<(), SyncError> {
        let deleting = deleted_at.is_some();
        self.set_deleted_at(id, deleted_at)?;
        let opposite = if deleting {
            Operation::Restore
        } else {
            Operation::Delete
        };
        // An unsent delete and an unsent restore cancel each other. Nothing else is touched.
        match self.open_item(id)? {
            Some(open) if open.item.op == opposite => self.remove_outbox(open.seq),
            _ => self.add_outbox(
                &OutboxItem {
                    mutation_id: next_mutation_id(),
                    op: if deleting {
                        Operation::Delete
                    } else {
                        Operation::Restore
                    },
                    entry_id: id.to_string(),
                    fields: None,
                    tags_add: None,
                    tags_remove: None,
                    tags_order: None,
                    sent: false,
                    parked: None,
                },
                deleted_at,
            ),
        }
    }

    pub fn resend_refused(&self) -> Result<(), SyncError> {
        // Sent again as they were: the same mutation ids, so the server applies each once.
        self.db.execute(
            "update outbox set parked = 0, sent = 0 where parked = 1",
            [],
        )?;
        self.db.execute(
            "update audio set state = 'pending' where state = 'conflict'",
            [],
        )?;
        Ok(())
    }

    /// The entry's newest outbox item, if it can still be changed (never sent, not parked).
    fn open_item(&self, entry_id: &str) -> Result<Option<OutboxRow>, SyncError> {
        Ok(self
            .outbox_for(entry_id)?
            .pop()
            .filter(|last| !last.item.sent && last.item.parked != Some(true)))
    }

    /// Adds tags to an entry locally and returns their display forms for the outbox.
    fn add_tags(&self, entry_id: &str, raws: &[String]) -> Result<Vec<String>, SyncError> {
        let mut display = Vec::new();
        for raw in raws {
            let name = normalize_tag_name(raw);
            if name.is_empty() {
                continue;
            }
            self.add_entry_tag(entry_id, &name)?;
            // A tag the device has not seen from the server yet gets a provisional row.
            if self.tag(&name)?.is_none() {
                self.put_tag(&Tag {
                    name: name.clone(),
                    display_name: tag_display_name(raw),
                    color: None,
                })?;
            }
            display.push(tag_display_name(raw));
        }
        Ok(display)
    }

    pub fn apply_fields(&self, entry_id: &str, fields: &Fields) -> Result<(), SyncError> {
        let set: Vec<(Column, Option<rusqlite::types::Value>)> = fields
            .iter()
            .filter_map(|(key, value)| {
                editable(key).map(|column| (column, value.as_str().map(|s| s.to_string().into())))
            })
            .collect();
        self.update_entry(entry_id, &set)
    }

    // What the server's answers do. Each runs inside the one transaction of its page or reply.

    /// Writes a server snapshot, then puts the entry's pending local changes back on top.
    pub fn apply_server_entry(&self, snapshot: &Fields, now: &str) -> Result<String, SyncError> {
        let id = self.put_entry_snapshot(snapshot)?;
        for row in self.outbox_for(&id)? {
            match row.item.op {
                Operation::Delete => {
                    self.set_deleted_at(&id, Some(row.deleted_at.as_deref().unwrap_or(now)))?
                }
                Operation::Restore => self.set_deleted_at(&id, None)?,
                Operation::Put => {
                    self.apply_fields(&id, &row.item.fields.clone().unwrap_or_default())?;
                    for raw in row.item.tags_add.iter().flatten() {
                        self.add_entry_tag(&id, &normalize_tag_name(raw))?;
                    }
                    for name in row.item.tags_remove.iter().flatten() {
                        self.remove_entry_tag(&id, name)?;
                    }
                    if let Some(order) = &row.item.tags_order {
                        self.order_entry_tags(&id, order)?;
                    }
                }
            }
        }
        Ok(id)
    }

    pub fn apply_change(&self, change: &Value, now: &str) -> Result<Applied, SyncError> {
        let kind = change.get("kind").and_then(Value::as_str);
        let required = |value: Option<&Value>| -> Result<Value, SyncError> {
            value
                .cloned()
                .ok_or_else(|| malformed(format!("change {}", kind.unwrap_or("without a kind"))))
        };
        let text = |value: Option<&Value>| -> Result<String, SyncError> {
            required(value)?
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| malformed(format!("change {}", kind.unwrap_or("without a kind"))))
        };
        match kind {
            Some("entry.upsert") => {
                let data: Fields = match required(change.get("data"))? {
                    Value::Object(map) => map.into_iter().collect(),
                    _ => return Err(malformed("change entry.upsert")),
                };
                Ok(Applied::Upserted(self.apply_server_entry(&data, now)?))
            }
            Some("entry.delete") => {
                // A purge: the only thing that removes an entry, its pending changes and its audio.
                let id = text(change.get("id"))?;
                self.delete_entry(&id)?;
                Ok(Applied::Purged(id))
            }
            Some("tag.upsert") => {
                let data = required(change.get("data"))?;
                self.put_tag(&Tag {
                    name: text(data.get("name"))?,
                    display_name: text(data.get("displayName"))?,
                    color: data
                        .get("color")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                })?;
                Ok(Applied::Other)
            }
            Some("tag.delete") => {
                self.delete_tag(&text(change.get("name"))?)?;
                Ok(Applied::Other)
            }
            Some("settings.upsert") => {
                self.set_kv("settings", &to_text(&required(change.get("data"))?)?)?;
                Ok(Applied::Other)
            }
            // A kind this version does not know changes nothing here.
            _ => Ok(Applied::Other),
        }
    }

    /// After a pull from zero: push again what the server lacks, without touching unsent work.
    pub fn reconcile_after_resync(
        &self,
        seen: &HashSet<String>,
        next_mutation_id: &mut dyn FnMut() -> String,
    ) -> Result<(), SyncError> {
        let mut missing: Vec<Entry> = self
            .entries()?
            .into_iter()
            .filter(|e| !seen.contains(&e.id))
            .collect();
        missing.sort_by_key(|a| a.recorded_at.clone() + &a.id);
        for entry in &missing {
            // One full create replaces the entry's pending edits; their effect is already in the local row.
            for row in self.outbox_for(&entry.id)? {
                if row.item.op == Operation::Put {
                    self.remove_outbox(row.seq)?;
                }
            }
            let mut tags_add = Vec::new();
            for name in &entry.tags {
                tags_add.push(self.tag(name)?.map_or(name.clone(), |t| t.display_name));
            }
            self.add_put(
                &entry.id,
                next_mutation_id(),
                creation_fields(entry),
                tags_add,
                Vec::new(),
                None,
            )?;
            self.update_entry(
                &entry.id,
                &[
                    (Column::Version, Some(0.into())),
                    (
                        Column::AudioStatus,
                        Some(AudioStatus::AwaitingUpload.as_str().to_string().into()),
                    ),
                ],
            )?;
        }
        // Audio the server no longer has is uploaded again; a conflict file stays a conflict.
        for audio in self.audio()? {
            if audio.state == AudioState::Uploaded
                && self
                    .entry(&audio.entry_id)?
                    .is_some_and(|e| e.audio_status == AudioStatus::AwaitingUpload)
            {
                self.set_audio_state(&audio.entry_id, AudioState::Pending)?;
            }
        }
        Ok(())
    }
}

/// JSON for a column that holds nothing rather than an empty list or object.
fn json_or_null_list(value: Option<&[String]>) -> Result<Option<String>, SyncError> {
    value.filter(|v| !v.is_empty()).map(to_text).transpose()
}

fn json_or_null_map(value: Option<&Fields>) -> Result<Option<String>, SyncError> {
    value.filter(|v| !v.is_empty()).map(to_text).transpose()
}

/// The schema of every database 0.1.4 left (the tables and indexes of its steps, by the
/// snapshot taken from it), at its `user_version`.
#[cfg(any(test, feature = "test-support"))]
const SCHEMA_OF_0_1_4: &str = include_str!("../fixtures/schema-v0.1.4.json");

/// Makes in `connection` a database as 0.1.4 left it, with no rows: the start of a test of
/// the update from there.
#[cfg(any(test, feature = "test-support"))]
pub fn make_schema_of_0_1_4(connection: &Connection) -> Result<(), SyncError> {
    let snapshot: Value =
        serde_json::from_str(SCHEMA_OF_0_1_4).map_err(|e| SyncError::Malformed(e.to_string()))?;
    let objects = snapshot["objects"].as_array().cloned().unwrap_or_default();
    for kind in ["table", "index"] {
        for object in objects.iter().filter(|o| o["type"] == kind) {
            // SQLite makes its own sequence table with the first autoincrement table.
            if object["name"] == "sqlite_sequence" {
                continue;
            }
            if let Some(sql) = object["sql"].as_str() {
                connection.execute_batch(sql)?;
            }
        }
    }
    connection.pragma_update(None, "user_version", snapshot["userVersion"].as_i64())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;
    use serde_json::{Value, json};

    use super::{MIGRATIONS, migrate};

    const SNAPSHOT: &str = super::SCHEMA_OF_0_1_4;

    fn schema(connection: &Connection) -> Value {
        let mut statement = connection
            .prepare("select type, name, tbl_name, sql from sqlite_master order by type, name")
            .unwrap();
        let objects = statement
            .query_map([], |row| {
                Ok(json!({
                    "type": row.get::<_, String>(0)?,
                    "name": row.get::<_, String>(1)?,
                    "table": row.get::<_, String>(2)?,
                    "sql": row.get::<_, Option<String>>(3)?,
                }))
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        Value::Array(objects)
    }

    fn version(connection: &Connection) -> i64 {
        connection
            .query_row("pragma user_version", [], |row| row.get(0))
            .unwrap()
    }

    /// Every device that ran 0.1.4 holds the schema its steps made, and is migrated on from
    /// there: those steps must still make exactly that schema.
    #[test]
    fn the_shipped_steps_still_make_the_schema_of_0_1_4() {
        let snapshot: Value = serde_json::from_str(SNAPSHOT).unwrap();
        let shipped = snapshot["userVersion"].as_u64().unwrap() as usize;
        let connection = Connection::open_in_memory().unwrap();
        for step in &MIGRATIONS[..shipped] {
            connection.execute_batch(step).unwrap();
        }
        assert_eq!(schema(&connection), snapshot["objects"]);
    }

    #[test]
    fn a_database_of_0_1_4_is_migrated_to_the_newest_schema() {
        let mut old = Connection::open_in_memory().unwrap();
        super::make_schema_of_0_1_4(&old).unwrap();
        migrate(&mut old).unwrap();

        let mut fresh = Connection::open_in_memory().unwrap();
        migrate(&mut fresh).unwrap();
        assert_eq!(version(&old), MIGRATIONS.len() as i64);
        assert_eq!(schema(&old), schema(&fresh));
    }

    #[test]
    fn all_is_read_once_more_for_the_order_of_tags_given_on_other_devices() {
        for (before, after) in [
            (
                r#"{"since":900,"epoch":"ep-1"}"#,
                r#"{"since":1,"epoch":null}"#,
            ),
            (
                r#"{"since":0,"epoch":"ep-1"}"#,
                r#"{"since":0,"epoch":"ep-1"}"#,
            ),
        ] {
            let mut old = Connection::open_in_memory().unwrap();
            super::make_schema_of_0_1_4(&old).unwrap();
            old.execute("insert into kv (key, value) values ('cursor', ?)", [before])
                .unwrap();
            migrate(&mut old).unwrap();
            let cursor: String = old
                .query_row("select value from kv where key = 'cursor'", [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(cursor, after);
        }
    }
}
