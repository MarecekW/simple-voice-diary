//! Requests to one server, as one device. Blocking: the engine and the app call it from
//! their own threads (never from an async runtime's worker, where a blocking client panics).
use std::io::Write;
use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::types::ErrorDto;

/// Sent with every request; the server refuses clients older than it supports. The desktop
/// app's crates carry the project's one version.
pub const CLIENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Method {
    Get,
    Put,
    Post,
    Delete,
    Patch,
}

impl Method {
    fn as_reqwest(self) -> reqwest::Method {
        match self {
            Self::Get => reqwest::Method::GET,
            Self::Put => reqwest::Method::PUT,
            Self::Post => reqwest::Method::POST,
            Self::Delete => reqwest::Method::DELETE,
            Self::Patch => reqwest::Method::PATCH,
        }
    }
}

/// Why a request did not give what was asked for: the server's error code and HTTP status,
/// or `network` with status 0 when the server could not be reached at all.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiFailure {
    pub code: String,
    pub status: u16,
}

impl ApiFailure {
    pub fn network() -> Self {
        Self {
            code: "network".into(),
            status: 0,
        }
    }

    pub fn is_network(&self) -> bool {
        self.status == 0
    }
}

impl std::fmt::Display for ApiFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.code, self.status)
    }
}

impl std::error::Error for ApiFailure {}

/// A raw answer: the status and the body as it came.
#[derive(Debug, Clone)]
pub struct Answer {
    pub status: u16,
    pub body: Vec<u8>,
}

impl Answer {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /// The body as JSON, if it is JSON.
    pub fn json(&self) -> Option<Value> {
        serde_json::from_slice(&self.body).ok()
    }
}

fn http() -> &'static reqwest::blocking::Client {
    static CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            // No limit on a whole transfer (an hour of audio is slow over a phone's hotspot),
            // but a connection that died (the network changed, the computer slept) is noticed
            // within about a minute and the transfer is tried again later.
            .timeout(None)
            .tcp_keepalive(Duration::from_secs(15))
            .tcp_keepalive_interval(Duration::from_secs(15))
            .tcp_keepalive_retries(4)
            .build()
            .expect("an HTTP client can be made")
    })
}

/// A short answer or none: the question "are you there?" must not hang for a minute.
fn probe_http() -> &'static reqwest::blocking::Client {
    static CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(4))
            .build()
            .expect("an HTTP client can be made")
    })
}

/// How long a request with a small body may take. Uploads and downloads have no limit: an
/// hour-long recording on a slow line takes as long as it takes.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct ApiClient {
    server_url: String,
    token: Option<String>,
}

impl ApiClient {
    pub fn new(server_url: &str, token: Option<String>) -> Self {
        Self {
            server_url: server_url.trim_end_matches('/').to_string(),
            token,
        }
    }

    /// The address of `path` (which starts with a slash), with the query in a stable order.
    pub fn url(&self, path: &str, query: &[(&str, &str)]) -> String {
        let mut sorted = query.to_vec();
        sorted.sort();
        let base = format!("{}{}", self.server_url, path);
        if sorted.is_empty() {
            return base;
        }
        reqwest::Url::parse_with_params(&base, &sorted).map_or(base, String::from)
    }

    fn builder(
        &self,
        client: &reqwest::blocking::Client,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
    ) -> reqwest::blocking::RequestBuilder {
        let mut request = client
            .request(method.as_reqwest(), self.url(path, query))
            .header("X-Client-Version", CLIENT_VERSION);
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }
        request
    }

    fn finish(
        response: reqwest::Result<reqwest::blocking::Response>,
    ) -> Result<Answer, ApiFailure> {
        let response = response.map_err(|_| ApiFailure::network())?;
        let status = response.status().as_u16();
        let body = response.bytes().map_err(|_| ApiFailure::network())?;
        Ok(Answer {
            status,
            body: body.to_vec(),
        })
    }

    /// Sends a request as it is, with headers and an optional JSON body. `network` when there
    /// is no answer; any answer, whatever its status, otherwise.
    pub fn raw(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        headers: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<Answer, ApiFailure> {
        let mut request = self
            .builder(http(), method, path, query)
            .timeout(REQUEST_TIMEOUT);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        Self::finish(request.send())
    }

    /// `GET path` with a short timeout: is the server there?
    pub fn probe(&self, path: &str) -> Result<Answer, ApiFailure> {
        Self::finish(self.builder(probe_http(), Method::Get, path, &[]).send())
    }

    /// Uploads a file as the request's body, streamed from disk.
    pub fn upload(
        &self,
        method: Method,
        path: &str,
        headers: &[(&str, &str)],
        file: &Path,
    ) -> Result<Answer, ApiFailure> {
        let opened = std::fs::File::open(file).map_err(|_| ApiFailure {
            code: "file.unreadable".into(),
            status: 0,
        })?;
        let length = opened.metadata().map(|m| m.len()).unwrap_or(0);
        let mut request = self.builder(http(), method, path, &[]);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let body = reqwest::blocking::Body::sized(opened, length);
        Self::finish(request.body(body).send())
    }

    /// Downloads the answer's body into `file`. The file is there only after a complete,
    /// successful download; `progress` hears the share received so far.
    pub fn download(
        &self,
        path: &str,
        file: &Path,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), ApiFailure> {
        let mut response = self
            .builder(http(), Method::Get, path, &[])
            .send()
            .map_err(|_| ApiFailure::network())?;
        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(ApiFailure {
                code: "download.failed".into(),
                status,
            });
        }
        let expected = response.content_length();
        let folder = file.parent().unwrap_or(Path::new("."));
        std::fs::create_dir_all(folder).map_err(|_| ApiFailure::network())?;
        // A name of its own: two downloads of one entry (the cache and a play) never share it.
        let mut unique = [0u8; 8];
        let _ = getrandom::fill(&mut unique);
        let tag: String = unique.iter().map(|b| format!("{b:02x}")).collect();
        let temporary = file.with_extension(format!("{tag}.part"));
        let result = (|| -> std::io::Result<()> {
            let mut out = std::fs::File::create(&temporary)?;
            let mut received: u64 = 0;
            let mut buffer = vec![0u8; 64 * 1024];
            loop {
                let read = std::io::Read::read(&mut response, &mut buffer)?;
                if read == 0 {
                    break;
                }
                out.write_all(&buffer[..read])?;
                received += read as u64;
                if let Some(total) = expected.filter(|t| *t > 0) {
                    progress((received as f64 / total as f64).min(1.0));
                }
            }
            if expected.is_some_and(|total| total != received) {
                return Err(std::io::Error::other("the download ended early"));
            }
            out.sync_all()?;
            std::fs::rename(&temporary, file)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temporary);
            return Err(ApiFailure::network());
        }
        Ok(())
    }

    /// A request with an optional JSON body, answered with JSON of type `T`.
    pub fn call<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<T, ApiFailure> {
        let answer = self.answer(method, path, query, body)?;
        serde_json::from_slice(&answer.body).map_err(|_| ApiFailure {
            code: "response.unreadable".into(),
            status: answer.status,
        })
    }

    /// A request whose answer has no body worth reading.
    pub fn run(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<(), ApiFailure> {
        self.answer(method, path, query, body).map(|_| ())
    }

    fn answer(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<Answer, ApiFailure> {
        let answer = self.raw(method, path, query, &[], body)?;
        if answer.ok() {
            return Ok(answer);
        }
        let code = serde_json::from_slice::<ErrorDto>(&answer.body)
            .map(|error| error.code)
            .unwrap_or_else(|_| format!("http.{}", answer.status));
        Err(ApiFailure {
            code,
            status: answer.status,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_url_joins_the_server_and_the_path_with_a_sorted_query() {
        let client = ApiClient::new("http://diary.local:3000/", Some("t".into()));
        assert_eq!(
            client.url("/api/v1/sync/changes", &[("since", "4"), ("epoch", "e 1")]),
            "http://diary.local:3000/api/v1/sync/changes?epoch=e+1&since=4"
        );
        let under_a_path = ApiClient::new("https://example.com/diary", None);
        assert_eq!(
            under_a_path.url("/healthz", &[]),
            "https://example.com/diary/healthz"
        );
    }

    #[test]
    fn no_answer_is_a_network_failure() {
        // Port 9 on the loopback address: nothing listens there.
        let client = ApiClient::new("http://127.0.0.1:9", None);
        let failure = client.probe("/healthz").unwrap_err();
        assert!(failure.is_network());
    }
}
