//! Serves the app's audio to its web view over loopback HTTP. WebKitGTK cannot play media
//! from a custom URL scheme (Tauri's asset protocol fails there with NotSupportedError),
//! while every engine plays HTTP with range requests; one path for all three systems.
//! Only this machine can connect, and every URL carries a secret made at launch.

use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::path::PathBuf;

use axum::Router;
use tower_http::services::ServeDir;

pub struct MediaServer {
    base: String,
}

impl MediaServer {
    /// Starts serving each folder under its name: `<base>/<name>/<file>`.
    pub fn start(folders: Vec<(&'static str, PathBuf)>) -> std::io::Result<Self> {
        let mut secret = [0u8; 24];
        getrandom::fill(&mut secret).map_err(std::io::Error::other)?;
        let token: String = secret.iter().map(|b| format!("{b:02x}")).collect();
        let mut routes = Router::new();
        for (name, folder) in folders {
            routes = routes.nest_service(&format!("/{token}/{name}"), ServeDir::new(folder));
        }
        let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        tauri::async_runtime::spawn(async move {
            if let Ok(listener) = tokio::net::TcpListener::from_std(listener) {
                let _ = axum::serve(listener, routes).await;
            }
        });
        Ok(Self {
            base: format!("http://127.0.0.1:{port}/{token}"),
        })
    }

    pub fn url(&self, folder: &str, file: &str) -> String {
        format!("{}/{folder}/{file}", self.base)
    }
}
