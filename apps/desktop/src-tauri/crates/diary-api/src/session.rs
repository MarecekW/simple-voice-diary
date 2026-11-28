//! Who is signed in on this computer, and to which server.
//!
//! The token is in a file only its owner can read, not in the system's keychain: a published
//! build is not signed with a stable identity, and the keychain would ask for the login
//! password after every update.
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::ApiClient;

/// The server's limits on what is typed and uploaded, as it last said them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_upload_mb: u64,
    /// The longest recording the server accepts.
    pub max_recording_seconds: u64,
    pub title_max_length: u32,
    pub note_max_length: u32,
    pub tag_max_length: u32,
    pub tags_per_entry: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub server_url: String,
    /// Identifies the server; with `user_id` it names the local database.
    pub instance_id: String,
    pub token: String,
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub is_admin: bool,
    pub must_change_password: bool,
    pub limits: Limits,
}

impl Session {
    /// The local database of one user on one server. Another user never opens the same file.
    pub fn database_key(&self) -> String {
        format!("{}_{}", self.instance_id, self.user_id)
    }

    /// A client that speaks as this device.
    pub fn client(&self) -> ApiClient {
        ApiClient::new(&self.server_url, Some(self.token.clone()))
    }
}

fn session_file(directory: &Path) -> PathBuf {
    directory.join("session.json")
}

/// The saved session, or none when there is none or it cannot be read: then the app asks to
/// sign in, and nothing else in the folder is touched.
pub fn load_session(directory: &Path) -> Option<Session> {
    let text = std::fs::read(session_file(directory)).ok()?;
    serde_json::from_slice(&text).ok()
}

/// Writes the session, or removes it when there is none.
pub fn save_session(directory: &Path, session: Option<&Session>) -> std::io::Result<()> {
    let path = session_file(directory);
    let Some(session) = session else {
        return match std::fs::remove_file(&path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        };
    };
    let data = serde_json::to_vec(session).map_err(std::io::Error::other)?;
    // Written to a new file made with its permissions, then moved over the old one, so the
    // token is never readable by others, not even briefly, and a crash leaves one whole file.
    let temporary = directory.join("session.json.new");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary)?;
    file.write_all(&data)?;
    file.sync_all()?;
    std::fs::rename(&temporary, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session() -> Session {
        Session {
            server_url: "http://diary.local:3000".into(),
            instance_id: "i1".into(),
            token: "secret".into(),
            user_id: "u1".into(),
            username: "admin".into(),
            display_name: "Alex".into(),
            is_admin: true,
            must_change_password: false,
            limits: Limits {
                max_upload_mb: 200,
                max_recording_seconds: 28_800,
                title_max_length: 200,
                note_max_length: 20_000,
                tag_max_length: 50,
                tags_per_entry: 20,
            },
        }
    }

    #[test]
    fn a_session_is_saved_for_its_owner_only_and_read_back() {
        let folder = tempfile::tempdir().unwrap();
        save_session(folder.path(), Some(&session())).unwrap();
        assert_eq!(load_session(folder.path()), Some(session()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(folder.path().join("session.json"))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        save_session(folder.path(), None).unwrap();
        assert_eq!(load_session(folder.path()), None);
        save_session(folder.path(), None).unwrap();
    }

    #[test]
    fn the_database_is_named_by_server_and_user() {
        assert_eq!(session().database_key(), "i1_u1");
    }

    #[test]
    fn a_session_is_written_with_camel_case_keys() {
        let folder = tempfile::tempdir().unwrap();
        save_session(folder.path(), Some(&session())).unwrap();
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(folder.path().join("session.json")).unwrap())
                .unwrap();
        for key in ["serverUrl", "instanceId", "userId", "token", "limits"] {
            assert!(json.get(key).is_some(), "{key}");
        }
    }
}
