//! How the engine talks to the server. The engine knows paths and bodies; the transport adds
//! the server's address and the session, and streams audio files.
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

use diary_api::{ApiClient, Method};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub struct SyncRequest {
    pub method: Method,
    /// Path without query, e.g. `/api/v1/entries/123`.
    pub path: String,
    pub query: BTreeMap<String, String>,
    pub headers: BTreeMap<String, String>,
    /// JSON body. None when there is none, or when `file` is set.
    pub body: Option<Value>,
    /// An audio upload: the transport streams this entry's local capture file as the body.
    pub file: Option<String>,
}

impl SyncRequest {
    pub(crate) fn new(method: Method, path: String) -> Self {
        Self {
            method,
            path,
            query: BTreeMap::new(),
            headers: BTreeMap::new(),
            body: None,
            file: None,
        }
    }

    /// `GET /path`, as the vectors name a request.
    pub fn line(&self) -> String {
        let method = match self.method {
            Method::Get => "GET",
            Method::Put => "PUT",
            Method::Post => "POST",
            Method::Delete => "DELETE",
            Method::Patch => "PATCH",
        };
        format!("{method} {}", self.path)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SyncResponse {
    pub status: u16,
    /// The decoded JSON body, if the response had one.
    pub body: Option<Value>,
}

/// No response arrived. Every other outcome is a response, whatever its status.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NetworkError;

pub trait SyncTransport: Send + Sync {
    /// Sends one request and returns whatever the server answered, whatever its status.
    fn send(&self, request: &SyncRequest) -> Result<SyncResponse, NetworkError>;
}

/// The engine's requests over HTTP, as the session of the running sync cycle. The engine
/// speaks in plain requests (the vectors are written that way), so this is plumbing.
pub struct HttpTransport {
    client: Mutex<Option<ApiClient>>,
    captures: PathBuf,
}

impl HttpTransport {
    /// `captures`: the folder of this device's recordings, `<entry id>.aac`.
    pub fn new(captures: PathBuf) -> Self {
        Self {
            client: Mutex::new(None),
            captures,
        }
    }

    /// The client of the cycle about to run, or None between cycles: nothing is sent then.
    pub fn set_client(&self, client: Option<ApiClient>) {
        *self.client.lock().unwrap_or_else(|e| e.into_inner()) = client;
    }
}

impl SyncTransport for HttpTransport {
    fn send(&self, request: &SyncRequest) -> Result<SyncResponse, NetworkError> {
        let client = self
            .client
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .ok_or(NetworkError)?;
        let headers: Vec<(&str, &str)> = request
            .headers
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        let answer = match &request.file {
            Some(entry_id) => {
                let file = self.captures.join(format!("{entry_id}.aac"));
                client.upload(request.method, &request.path, &headers, &file)
            }
            None => {
                let query: Vec<(&str, &str)> = request
                    .query
                    .iter()
                    .map(|(k, v)| (k.as_str(), v.as_str()))
                    .collect();
                client.raw(
                    request.method,
                    &request.path,
                    &query,
                    &headers,
                    request.body.as_ref(),
                )
            }
        }
        .map_err(|_| NetworkError)?;
        // A proxy's HTML error page, or no body at all, is simply no body.
        Ok(SyncResponse {
            status: answer.status,
            body: answer.json(),
        })
    }
}
