//! What the windows may ask of the core. Each runs on a blocking thread: the engine, the
//! network and the recorder block.

use std::sync::Arc;

use diary_api::Method;
use diary_sync::Fields;
use serde::Deserialize;
use serde_json::Value;
use tauri::State;
use ts_rs::TS;

use crate::core::state::{AppState, Microphone};
use crate::core::{Answer, AudioSource, Core, DiaryData, Ending, ServerFound};
use crate::media::MediaServer;

type Shared<'a> = State<'a, Arc<Core>>;

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .expect("a command's thread does not panic")
}

#[tauri::command]
pub fn app_state(core: Shared<'_>) -> AppState {
    core.state()
}

#[tauri::command]
pub async fn diary_data(core: Shared<'_>) -> Result<Option<DiaryData>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.diary_data()).await)
}

#[tauri::command]
pub async fn connect(core: Shared<'_>, address: String) -> Result<Option<ServerFound>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.connect(&address)).await)
}

#[tauri::command]
pub async fn sign_in(
    core: Shared<'_>,
    found: ServerFound,
    username: String,
    password: String,
    display_name: Option<String>,
) -> Result<Option<String>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.sign_in(&found, &username, &password, display_name.as_deref())).await)
}

#[tauri::command]
pub async fn change_password(
    core: Shared<'_>,
    current: String,
    new: String,
) -> Result<Option<String>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.change_password(&current, &new)).await)
}

#[tauri::command]
pub async fn sign_out(core: Shared<'_>) -> Result<(), ()> {
    let core = Arc::clone(&core);
    blocking(move || core.sign_out()).await;
    Ok(())
}

#[tauri::command]
pub async fn toggle_recording(core: Shared<'_>) -> Result<Option<String>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.toggle_recording()).await)
}

#[tauri::command]
pub async fn stop_recording(core: Shared<'_>, ending: Ending) -> Result<Option<String>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.stop_recording(ending, true)).await)
}

#[tauri::command]
pub fn request_microphone(core: Shared<'_>) {
    core.request_microphone();
}

#[derive(Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Edit {
    #[ts(type = "Record<string, string | null>")]
    pub fields: Fields,
    pub tags_add: Vec<String>,
    pub tags_remove: Vec<String>,
}

#[tauri::command]
pub async fn edit_entry(core: Shared<'_>, entry_id: String, edit: Edit) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.edit(&entry_id, edit.fields, edit.tags_add, edit.tags_remove)).await)
}

#[tauri::command]
pub async fn delete_entry(core: Shared<'_>, entry_id: String) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.delete(&entry_id)).await)
}

#[tauri::command]
pub async fn restore_entry(core: Shared<'_>, entry_id: String) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.restore(&entry_id)).await)
}

#[tauri::command]
pub async fn set_tag_color(
    core: Shared<'_>,
    name: String,
    color: Option<String>,
) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.set_tag_color(&name, color.as_deref())).await)
}

#[tauri::command]
pub async fn change_settings(core: Shared<'_>, patch: Value) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.change_settings(&patch)).await)
}

#[tauri::command]
pub async fn rename(core: Shared<'_>, name: String) -> Result<(), ()> {
    let core = Arc::clone(&core);
    blocking(move || core.rename(&name)).await;
    Ok(())
}

#[tauri::command]
pub fn sync_now(core: Shared<'_>) {
    core.ask_sync(true);
}

#[tauri::command]
pub async fn resend_refused(core: Shared<'_>) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.resend_refused()).await)
}

#[tauri::command]
pub async fn audio_source(
    core: Shared<'_>,
    media: State<'_, Arc<MediaServer>>,
    entry_id: String,
) -> Result<Option<AudioSource>, ()> {
    let core = Arc::clone(&core);
    let media = Arc::clone(&media);
    Ok(blocking(move || core.audio_source(&entry_id, &media)).await)
}

#[derive(Deserialize, TS, Clone, Copy)]
#[ts(export)]
pub enum HttpMethod {
    #[serde(rename = "GET")]
    Get,
    #[serde(rename = "POST")]
    Post,
    #[serde(rename = "PATCH")]
    Patch,
    #[serde(rename = "PUT")]
    Put,
    #[serde(rename = "DELETE")]
    Delete,
}

#[tauri::command]
pub async fn api(
    core: Shared<'_>,
    method: HttpMethod,
    path: String,
    body: Option<Value>,
) -> Result<Option<Answer>, ()> {
    let core = Arc::clone(&core);
    let method = match method {
        HttpMethod::Get => Method::Get,
        HttpMethod::Post => Method::Post,
        HttpMethod::Patch => Method::Patch,
        HttpMethod::Put => Method::Put,
        HttpMethod::Delete => Method::Delete,
    };
    Ok(blocking(move || core.api(method, &path, body.as_ref())).await)
}

#[tauri::command]
pub fn microphones() -> Vec<Microphone> {
    diary_audio::microphones()
        .into_iter()
        .map(|m| Microphone {
            id: m.id,
            name: m.name,
        })
        .collect()
}

#[tauri::command]
pub fn choose_microphone(core: Shared<'_>, microphone: Option<Microphone>) {
    core.set_prefs(|prefs| prefs.microphone = microphone);
}

#[tauri::command]
pub fn choose_cache(core: Shared<'_>, days: Option<u32>) {
    core.choose_cache(days);
}

#[tauri::command]
pub async fn remove_older_copies(core: Shared<'_>) -> Result<(), ()> {
    let core = Arc::clone(&core);
    blocking(move || core.remove_older_copies()).await;
    Ok(())
}

#[tauri::command]
pub async fn prepare_audio(core: Shared<'_>, entry_id: String) -> Result<Option<String>, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.prepare_audio(&entry_id)).await)
}

#[tauri::command]
pub async fn save_audio(core: Shared<'_>, entry_id: String, target: String) -> Result<bool, ()> {
    let core = Arc::clone(&core);
    Ok(blocking(move || core.save_audio(&entry_id, std::path::Path::new(&target))).await)
}

/// Chooses the global hotkey, or clears it with `None`. Says whether it could be taken: a
/// shortcut another app holds cannot.
#[tauri::command]
pub fn set_hotkey(app: tauri::AppHandle, core: Shared<'_>, shortcut: Option<String>) -> bool {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcuts = app.global_shortcut();
    let old = core.state().prefs.hotkey;
    if let Some(old) = &old {
        let _ = shortcuts.unregister(old.as_str());
    }
    let taken = shortcut
        .as_deref()
        .is_none_or(|keys| shortcuts.register(keys).is_ok());
    if taken {
        core.set_prefs(|prefs| prefs.hotkey = shortcut);
        core.hotkey_held(false);
    } else {
        // Another app holds the new one: the old one stays as it was.
        core.take_hotkey(|keys| shortcuts.register(keys).is_ok());
    }
    taken
}

/// Settings opened: takes the saved hotkey if another app held it and has let it go.
#[tauri::command]
pub fn take_hotkey(app: tauri::AppHandle, core: Shared<'_>) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcuts = app.global_shortcut();
    core.take_hotkey(|keys| shortcuts.is_registered(keys) || shortcuts.register(keys).is_ok());
}

/// From the panel: the diary window in front.
#[tauri::command]
pub fn open_diary(app: tauri::AppHandle) {
    crate::show_main(&app);
}

#[tauri::command]
pub fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

/// "Share…" (the Mac): the entry's audio under `name`, in the system's share picker at
/// `(x, y)` in the diary window. Says whether the picker was shown.
#[tauri::command]
pub async fn share_audio(
    app: tauri::AppHandle,
    core: Shared<'_>,
    entry_id: String,
    name: String,
    x: f64,
    y: f64,
) -> Result<bool, ()> {
    let sharing = Arc::clone(&core);
    let copy = blocking(move || sharing.copy_to_share(&entry_id, &name)).await;
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        // The copy that failed has been said already.
        let Some(file) = copy else {
            return Ok(false);
        };
        let shown = app
            .get_webview_window("main")
            .is_some_and(|window| crate::share::show(&window, &file, x, y));
        if !shown {
            core.fail(crate::core::state::Failure::Share);
        }
        Ok(shown)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, core, copy, x, y);
        Ok(false)
    }
}

/// The menu-bar panel's page has drawn its first frame.
#[tauri::command]
pub fn panel_drawn(windows: State<'_, crate::windows::Windows>) {
    windows
        .panel_drawn
        .store(true, std::sync::atomic::Ordering::Relaxed);
}
