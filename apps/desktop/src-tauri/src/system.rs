//! How the app lives on this computer: in the menu bar, in the Dock, opened at login. These are
//! this computer's, not the account's.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_autostart::ManagerExt;
use ts_rs::TS;

use crate::core::Core;

/// What opening at login can be now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum LoginItem {
    Off,
    On,
    /// On the Mac only the copy in Applications may open at login: the system's login items
    /// work from there only.
    Unavailable,
}

/// The Dock icon follows the setting; without one the app is still in front.
pub fn apply_dock(app: &AppHandle, on: bool) {
    #[cfg(target_os = "macos")]
    {
        let policy = if on {
            tauri::ActivationPolicy::Regular
        } else {
            tauri::ActivationPolicy::Accessory
        };
        let _ = app.set_activation_policy(policy);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, on);
}

/// The app is never hidden from both the menu bar and the Dock (`Core::set_prefs` turns the
/// other one back on); the Dock follows whatever the settings end up as.
#[tauri::command]
pub fn show_in_dock(app: AppHandle, core: State<'_, Arc<Core>>, on: bool) {
    core.set_prefs(|prefs| prefs.show_in_dock = on);
    apply_dock(&app, core.state().prefs.show_in_dock);
}

#[tauri::command]
pub fn show_in_menu_bar(app: AppHandle, core: State<'_, Arc<Core>>, on: bool) {
    core.set_prefs(|prefs| prefs.show_in_menu_bar = on);
    apply_dock(&app, core.state().prefs.show_in_dock);
}

/// The microphone the system records with when none is chosen here.
#[tauri::command]
pub fn default_microphone() -> Option<crate::core::state::Microphone> {
    diary_audio::default_microphone().map(|m| crate::core::state::Microphone {
        id: m.id,
        name: m.name,
    })
}

/// Whether an app may listen for a key pressed in any app: not on Wayland, which gives that
/// to no app.
#[tauri::command]
pub fn global_hotkey_available() -> bool {
    !(cfg!(target_os = "linux")
        && std::env::var("XDG_SESSION_TYPE").is_ok_and(|kind| kind == "wayland"))
}

fn may_open_at_login() -> bool {
    if !cfg!(target_os = "macos") {
        return true;
    }
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.canonicalize().ok())
        .is_some_and(|exe| exe.starts_with("/Applications"))
}

/// Opening at login is the system's, so it is read from there each time.
#[tauri::command]
pub fn login_item(app: AppHandle) -> LoginItem {
    if !may_open_at_login() {
        return LoginItem::Unavailable;
    }
    match app.autolaunch().is_enabled() {
        Ok(true) => LoginItem::On,
        _ => LoginItem::Off,
    }
}

/// Turns opening at login on or off. Says whether that was done.
#[tauri::command]
pub fn open_at_login(app: AppHandle, on: bool) -> bool {
    if !may_open_at_login() {
        return false;
    }
    let launcher = app.autolaunch();
    if on {
        launcher.enable().is_ok()
    } else {
        launcher.disable().is_ok()
    }
}
