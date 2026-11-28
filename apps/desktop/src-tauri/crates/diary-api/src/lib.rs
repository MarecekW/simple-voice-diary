//! The server's API as the desktop app speaks it: the types generated from
//! `spec/api/openapi.json`, the session, and a hand-written transport, because the sync engine
//! speaks in raw requests and audio goes to and from files.

mod client;
mod release;
mod session;

pub use client::{Answer, ApiClient, ApiFailure, CLIENT_VERSION, Method};
pub use release::{
    AppUpdate, MIN_SERVER_VERSION, RELEASES_URL, REPO_URL, VersionStanding, compare_versions,
    notes_url, standing, update,
};
pub use session::{Limits, Session, load_session, save_session};

/// The generated types (`components.schemas`).
#[allow(clippy::all, missing_docs)]
pub mod types {
    include!(concat!(env!("OUT_DIR"), "/api.rs"));
}

#[cfg(test)]
#[allow(clippy::all, dead_code)]
mod contract_shapes {
    include!(concat!(env!("OUT_DIR"), "/contract_shapes.rs"));
}

#[cfg(test)]
mod contract_tests;
