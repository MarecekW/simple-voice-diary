//! The desktop app's local diary and its sync with the server: the store, the engine that
//! passes `spec/sync/vectors`, and the rules shared with the other clients.

mod engine;
mod model;
pub mod rules;
mod store;
mod transport;

pub use engine::{EngineOptions, OpenStore, PurgedHook, SyncEngine, SyncProblem, file_store};
pub use model::{
    AudioFile, AudioState, AudioStatus, Auth, Cursor, Entry, Fields, LocalAction, LocalState,
    NewEntry, Operation, OutboxItem, ServerAudio, Tag, Theme, UserSettings,
};
#[cfg(any(test, feature = "test-support"))]
pub use store::make_schema_of_0_1_4;
pub use transport::{HttpTransport, NetworkError, SyncRequest, SyncResponse, SyncTransport};

/// A failure that is a bug, not a state of the sync: a database that cannot be written, or a
/// reply or stored row that is not what the protocol says. The operation that met it fails.
#[derive(Debug)]
pub enum SyncError {
    Database(rusqlite::Error),
    Malformed(String),
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Database(error) => write!(f, "database: {error}"),
            Self::Malformed(what) => write!(f, "malformed: {what}"),
        }
    }
}

impl std::error::Error for SyncError {}

impl From<rusqlite::Error> for SyncError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

#[cfg(test)]
mod engine_tests;
#[cfg(test)]
mod rules_tests;
#[cfg(test)]
mod vector_runner;
