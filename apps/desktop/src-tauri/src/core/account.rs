//! Signing in and out, and the changes a user makes.

use std::sync::Arc;

use diary_api::{ApiClient, Limits, Method, Session, types};
use diary_sync::{Fields, LocalAction};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use super::state::{Account, AppState, Failure, Hint};
use super::{Core, lock, util};

/// What the sign-in screen learns about an address.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ServerFound {
    pub url: String,
    pub instance_id: String,
    pub needs_setup: bool,
}

/// A server's answer to a call the windows make (devices, users, the server's state), as it
/// came: typed in the UI by the generated TypeScript client.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Answer {
    pub status: u16,
    #[ts(type = "unknown")]
    pub body: Option<Value>,
}

pub fn view(session: &Session) -> Account {
    Account {
        server_url: session.server_url.clone(),
        username: session.username.clone(),
        display_name: session.display_name.clone(),
        is_admin: session.is_admin,
        must_change_password: session.must_change_password,
        title_max_length: session.limits.title_max_length,
        note_max_length: session.limits.note_max_length,
        tag_max_length: session.limits.tag_max_length,
        tags_per_entry: session.limits.tags_per_entry,
    }
}

pub fn limits(me: &types::MeDtoLimits) -> Limits {
    let count = |n: i64| u32::try_from(n).unwrap_or(0);
    Limits {
        max_upload_mb: u64::try_from(me.max_upload_mb).unwrap_or(0),
        max_recording_seconds: u64::try_from(me.max_recording_seconds).unwrap_or(0),
        title_max_length: count(me.title_max_length),
        note_max_length: count(me.note_max_length),
        tag_max_length: count(me.tag_max_length),
        tags_per_entry: count(me.tags_per_entry),
    }
}

/// Trims, removes a trailing slash, and adds https:// when no scheme was typed.
pub fn server_url(typed: &str) -> Option<String> {
    let text = typed.trim().trim_end_matches('/');
    if text.is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    Some(
        if lower.starts_with("http://") || lower.starts_with("https://") {
            text.to_owned()
        } else {
            format!("https://{text}")
        },
    )
}

/// What an edit of an entry changes.
#[derive(Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Edit {
    #[ts(type = "Record<string, string | null>")]
    pub fields: Fields,
    pub tags_add: Vec<String>,
    pub tags_remove: Vec<String>,
    /// All the entry's tags in their new order; null when that stays.
    pub tags_order: Option<Vec<String>>,
}

impl Core {
    /// Opens the signed-in user's database, recovers, and syncs. At launch and after sign-in.
    pub(super) fn open_diary(self: &Arc<Self>) {
        let Some(session) = self.session().filter(|s| !s.must_change_password) else {
            return;
        };
        if self
            .engine
            .apply(LocalAction::SignIn {
                user: session.database_key(),
            })
            .is_err()
        {
            return self.say(Hint::Failed);
        }
        (self.events.changed)();
        self.recover();
        self.measure_cache();
        self.ask_sync(true);
    }

    /// Changes the session and keeps it, for the transport and across launches. When it cannot
    /// be kept, the change holds for this run; says whether it was kept. A change the user made
    /// says so when it was not; one the server's answer made is written again by the next
    /// launch, which asks the server again.
    pub(super) fn set_session(&self, change: impl FnOnce(&mut Session)) -> bool {
        let next = {
            let mut inner = lock(&self.inner);
            let Some(session) = inner.session.as_mut() else {
                return true;
            };
            let before = session.clone();
            change(session);
            if *session == before {
                return true;
            }
            session.clone()
        };
        let saved = diary_api::save_session(&self.files.dir, Some(&next)).is_ok();
        self.update(|state| state.account = Some(view(&next)));
        saved
    }

    /// Asks the address whether it is a diary server and whether it has any account yet.
    pub fn connect(&self, typed: &str) -> Option<ServerFound> {
        let url = server_url(typed)?;
        let client = ApiClient::new(&url, None);
        let health = client
            .probe("/healthz")
            .ok()?
            .json()
            .and_then(|body| serde_json::from_value::<types::HealthDto>(body).ok())
            .filter(|h| h.status == "ok")?;
        let setup = client
            .call::<types::SetupStatusDto>(Method::Get, "/api/v1/setup/status", &[], None)
            .ok()?;
        Some(ServerFound {
            url,
            instance_id: health.instance_id,
            needs_setup: setup.needs_setup,
        })
    }

    /// Signs in, or creates the server's first account. Gives the error's code on failure.
    pub fn sign_in(
        self: &Arc<Self>,
        found: &ServerFound,
        username: &str,
        password: &str,
        display_name: Option<&str>,
    ) -> Option<String> {
        self.update(|state| state.signed_out_by_server = false);
        let mut body = json!({
            "username": username,
            "password": password,
            "deviceName": util::device_name(),
            "platform": util::platform(),
        });
        if let Some(name) = display_name {
            body["displayName"] = json!(name);
        }
        let path = if found.needs_setup {
            "/api/v1/setup/register"
        } else {
            "/api/v1/auth/login"
        };
        let answer = match ApiClient::new(&found.url, None).call::<types::SessionDto>(
            Method::Post,
            path,
            &[],
            Some(&body),
        ) {
            Ok(answer) => answer,
            Err(failure) => return Some(failure.code),
        };
        let me = answer.me;
        let next = Session {
            server_url: found.url.clone(),
            instance_id: found.instance_id.clone(),
            token: answer.token,
            user_id: me.user.id.clone(),
            username: me.user.username.clone(),
            display_name: me.user.display_name.clone(),
            is_admin: me.user.role == types::MeDtoUserRole::Admin,
            must_change_password: me.user.must_change_password,
            limits: limits(&me.limits),
        };
        if diary_api::save_session(&self.files.dir, Some(&next)).is_err() {
            return Some("internal".into());
        }
        lock(&self.inner).session = Some(next.clone());
        self.update(|state| state.account = Some(view(&next)));
        self.set_prefs(|prefs| prefs.last_server = found.url.clone());
        self.open_diary();
        None
    }

    /// Replaces a temporary password with the user's own, or the user's own with another.
    pub fn change_password(self: &Arc<Self>, current: &str, new: &str) -> Option<String> {
        let session = self.session()?;
        let body = json!({ "currentPassword": current, "newPassword": new });
        if let Err(failure) = session.client().run(
            Method::Post,
            "/api/v1/auth/change-password",
            &[],
            Some(&body),
        ) {
            return Some(failure.code);
        }
        // The diary is already open when the user changes a password of their own.
        if session.must_change_password {
            if !self.set_session(|s| s.must_change_password = false) {
                self.fail(Failure::NotKept);
            }
            self.open_diary();
        }
        None
    }

    /// Signs this computer out. A recording in progress is saved first: afterwards there is
    /// no diary for it to go to. What is only here stays, and uploads at the next sign-in.
    pub fn sign_out(self: &Arc<Self>) {
        self.save_recording_now();
        if let Some(session) = self.session() {
            let _ = session
                .client()
                .run(Method::Post, "/api/v1/auth/logout", &[], None);
        }
        self.end_session();
    }

    /// Forgets the session (signed out here, or revoked by the server). Local data stays.
    fn end_session(self: &Arc<Self>) {
        self.save_recording_now();
        {
            let mut inner = lock(&self.inner);
            inner.session = None;
            inner.me_asked = false;
            inner.failures = 0;
        }
        let forgotten = diary_api::save_session(&self.files.dir, None).is_ok();
        self.update(|state| {
            *state = AppState {
                // Kept, so the next failure's id is a new one.
                failure: state.failure,
                prefs: state.prefs.clone(),
                permission: state.permission,
                platform: state.platform.clone(),
                version: state.version.clone(),
                default_settings: state.default_settings.clone(),
                min_server_version: state.min_server_version.clone(),
                repo_url: state.repo_url.clone(),
                ..AppState::default()
            };
        });
        if !forgotten {
            self.fail(Failure::SessionKept);
        }
        (self.events.changed)();
    }

    /// The server signed this computer out: give up the session, and say so at sign-in.
    pub(super) fn sign_out_for_server(self: &Arc<Self>) {
        lock(&self.inner).sign_out_waits = false;
        self.end_session();
        self.update(|state| state.signed_out_by_server = true);
    }

    /// After a recording ended: the sign-out that waited for it. True when it happened.
    pub(super) fn sign_out_if_waiting(self: &Arc<Self>) -> bool {
        if !lock(&self.inner).sign_out_waits {
            return false;
        }
        self.sign_out_for_server();
        true
    }

    /// A change to the diary, kept here and then sent. One that cannot be kept is said as
    /// `failure`, and the window hears it was not kept.
    fn change(self: &Arc<Self>, action: LocalAction, failure: Failure) -> bool {
        if self.engine.apply(action).is_err() {
            self.fail(failure);
            return false;
        }
        self.ask_sync(true);
        true
    }

    pub fn edit(self: &Arc<Self>, entry_id: &str, edit: Edit) -> bool {
        self.change(
            LocalAction::EditEntry {
                id: entry_id.into(),
                fields: edit.fields,
                tags_add: edit.tags_add,
                tags_remove: edit.tags_remove,
                tags_order: edit.tags_order,
            },
            Failure::Edit,
        )
    }

    pub fn delete(self: &Arc<Self>, entry_id: &str) -> bool {
        self.change(
            LocalAction::DeleteEntry {
                id: entry_id.into(),
            },
            Failure::Delete,
        )
    }

    pub fn restore(self: &Arc<Self>, entry_id: &str) -> bool {
        self.change(
            LocalAction::RestoreEntry {
                id: entry_id.into(),
            },
            Failure::Restore,
        )
    }

    /// Sends again what the server refused (parked changes, conflicts), as they were.
    pub fn resend_refused(self: &Arc<Self>) -> bool {
        self.change(LocalAction::ResendRefused, Failure::Resend)
    }

    /// A tag's colour belongs to the tag, not the entry; the server keeps it.
    pub fn set_tag_color(&self, name: &str, color: Option<&str>) -> bool {
        let Some(session) = self.session() else {
            return false;
        };
        let body = json!({ "name": name, "color": color });
        let failed = session
            .client()
            .run(Method::Post, "/api/v1/tags/color", &[], Some(&body))
            .is_err();
        if failed {
            self.fail(Failure::TagColor);
        }
        self.ask_sync(true);
        !failed
    }

    /// Changes synced settings on the server. The window shows the change at once and takes
    /// it back if this says it could not be saved.
    pub fn change_settings(&self, patch: &Value) -> bool {
        let Some(session) = self.session() else {
            return false;
        };
        let saved = session
            .client()
            .run(Method::Patch, "/api/v1/me/settings", &[], Some(patch))
            .is_ok();
        if saved {
            self.ask_sync(true);
        } else {
            self.fail(Failure::Settings);
        }
        saved
    }

    pub fn rename(&self, name: &str) {
        let Some(session) = self.session() else {
            return;
        };
        if name.is_empty() || name == session.display_name {
            return;
        }
        let body = json!({ "displayName": name });
        let saved = session
            .client()
            .run(Method::Patch, "/api/v1/me/settings", &[], Some(&body))
            .is_ok();
        if !saved {
            self.fail(Failure::Name);
        } else if !self.set_session(|s| s.display_name = name.into()) {
            self.fail(Failure::NotKept);
        }
    }

    /// A call to the server's API as this account, for the pages that show the server's
    /// own lists (devices, users, the server's state). Only `/api/v1/` paths.
    pub fn api(&self, method: Method, path: &str, body: Option<&Value>) -> Option<Answer> {
        if !path.starts_with("/api/v1/") || path.contains("..") || path.contains('%') {
            return None;
        }
        let session = self.session()?;
        let answer = session.client().raw(method, path, &[], &[], body).ok()?;
        Some(Answer {
            status: answer.status,
            body: answer.json(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::server_url;

    #[test]
    fn reads_every_typed_address_as_the_phone_does() {
        let file = include_str!("../../../../../spec/rules/server-address.json");
        let rule: serde_json::Value = serde_json::from_str(file).unwrap();
        let cases = rule["cases"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let typed = case["typed"].as_str().unwrap();
            assert_eq!(
                server_url(typed).as_deref(),
                case["address"].as_str(),
                "{typed:?}"
            );
        }
    }
}
