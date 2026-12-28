//! The server and the apps share one version. What this app needs of the server, and where
//! new versions are published.
use std::cmp::Ordering;

use crate::CLIENT_VERSION;

/// The oldest server this app works with. Raised by
/// `npm run version:bump -- <kind> --needs-server` when the app relies on something new there.
pub const MIN_SERVER_VERSION: &str = "0.1.7";

/// The project's home: the source code, the issues and the releases.
pub const REPO_URL: &str = "https://github.com/MarecekW/simple-voice-diary";

/// Where new versions of the apps are published.
pub const RELEASES_URL: &str = "https://github.com/MarecekW/simple-voice-diary/releases/latest";

/// What one version brought: its release notes.
pub fn notes_url(version: &str) -> String {
    format!("{REPO_URL}/releases/tag/v{version}")
}

/// Compares `x.y.z` versions; a part that is not a number counts as 0.
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let parse = |v: &str| -> Vec<u64> { v.split('.').map(|p| p.parse().unwrap_or(0)).collect() };
    let (pa, pb) = (parse(a), parse(b));
    for i in 0..pa.len().max(pb.len()) {
        let (x, y) = (
            pa.get(i).copied().unwrap_or(0),
            pb.get(i).copied().unwrap_or(0),
        );
        if x != y {
            return x.cmp(&y);
        }
    }
    Ordering::Equal
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VersionStanding {
    Current,
    /// The server is older than this app needs: nothing syncs until it is updated.
    ServerTooOld,
    /// The server runs a newer version, so a newer app exists.
    UpdateAvailable(String),
}

/// What the server's version means for this app: too old for it, a newer app exists, or neither.
pub fn standing(server: &str, app: &str) -> VersionStanding {
    if server.is_empty() {
        return VersionStanding::Current;
    }
    if compare_versions(server, MIN_SERVER_VERSION) == Ordering::Less {
        return VersionStanding::ServerTooOld;
    }
    if compare_versions(server, app) == Ordering::Greater {
        return VersionStanding::UpdateAvailable(server.to_string());
    }
    VersionStanding::Current
}

/// What there is to do about this app's own version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AppUpdate {
    /// A newer app is published.
    Available(String),
    /// This app is too old for the server, which runs the version given (empty while it has not said).
    Needed(String),
}

/// Whether this app should be updated: a newer one is published, or the server refuses this
/// one (its 426) and nothing syncs until it is updated.
pub fn update(server: &str, outdated: bool) -> Option<AppUpdate> {
    if outdated {
        return Some(AppUpdate::Needed(server.to_string()));
    }
    match standing(server, CLIENT_VERSION) {
        VersionStanding::UpdateAvailable(version) => Some(AppUpdate::Available(version)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_servers_version_says_whether_a_newer_app_exists_or_the_server_is_too_old() {
        assert_eq!(standing("", "0.2.0"), VersionStanding::Current);
        assert_eq!(standing("0.0.9", "0.2.0"), VersionStanding::ServerTooOld);
        assert_eq!(
            standing("0.3.0", "0.2.0"),
            VersionStanding::UpdateAvailable("0.3.0".into())
        );
        assert_eq!(standing("0.2.0", "0.2.0"), VersionStanding::Current);
        assert_eq!(
            standing(MIN_SERVER_VERSION, "99.0.0"),
            VersionStanding::Current
        );
    }

    #[test]
    fn versions_compare_by_number_not_by_text() {
        assert_eq!(compare_versions("0.10.0", "0.9.9"), Ordering::Greater);
        assert_eq!(compare_versions("1.0", "1.0.0"), Ordering::Equal);
        assert_eq!(compare_versions("1.x.0", "1.0.0"), Ordering::Equal);
    }

    #[test]
    fn an_update_is_needed_when_refused_and_available_when_the_server_is_newer() {
        assert_eq!(
            update("9.0.0", true),
            Some(AppUpdate::Needed("9.0.0".into()))
        );
        assert_eq!(
            update("99.0.0", false),
            Some(AppUpdate::Available("99.0.0".into()))
        );
        assert_eq!(update(CLIENT_VERSION, false), None);
    }
}
