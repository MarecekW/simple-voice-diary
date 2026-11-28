//! The desktop app: one window for the diary, which closing only hides, and everything that
//! must go on without it (recording, sync, the stored copies) in `core`.

mod commands;
mod core;
mod media;
mod power;
#[cfg(debug_assertions)]
mod self_test;
#[cfg(target_os = "macos")]
mod share;
mod system;
mod windows;
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod words;

use std::sync::Arc;

use tauri::{Emitter, Manager, RunEvent, WindowEvent};

use crate::core::files::Files;
use crate::core::{Core, Events};
use crate::media::MediaServer;
use crate::windows::Windows;

/// Where the hotkey's events go: one thread takes them in order.
struct Hotkey(std::sync::Mutex<std::sync::mpsc::Sender<bool>>);

/// Whether any of the app's windows has the focus: the app is in front.
fn app_is_active(app: &tauri::AppHandle) -> bool {
    app.webview_windows()
        .values()
        .any(|window| window.is_focused().unwrap_or(false))
}

/// Brings the diary forward; the menu-bar panel goes, its work handed to the window.
pub(crate) fn show_main(app: &tauri::AppHandle) {
    windows::close_panel(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    use tauri_plugin_global_shortcut::ShortcutState;
                    if let Some(hotkey) = app.try_state::<Hotkey>() {
                        let _ = hotkey
                            .0
                            .lock()
                            .map(|sender| sender.send(event.state() == ShortcutState::Pressed));
                    }
                })
                .build(),
        )
        .setup(|app| {
            let files = Files::new(app.path().app_local_data_dir()?)?;
            // A second copy on the same folder would adopt this one's live recording.
            let Some(lock) = files.take_lock() else {
                app.handle().exit(0);
                return Ok(());
            };
            app.manage(lock);
            let media = Arc::new(MediaServer::start(vec![
                ("captures", files.captures.clone()),
                ("cache", files.cache.clone()),
            ])?);
            app.manage(media);
            let handle = app.handle().clone();
            let (state, changed, level, fetched, inspect) = (
                handle.clone(),
                handle.clone(),
                handle.clone(),
                handle.clone(),
                handle.clone(),
            );
            let core = Core::new(
                files,
                Events {
                    state: Box::new(move |s| {
                        let _ = state.emit("state", s);
                        if let Some(windows) = state.try_state::<Windows>() {
                            windows.follow(&state, s);
                        }
                    }),
                    changed: Box::new(move || {
                        let _ = changed.emit("changed", ());
                    }),
                    level: Box::new(move |l| {
                        let _ = level.emit("level", l);
                    }),
                    fetched: Box::new(move |(id, share)| {
                        let _ = fetched.emit("fetched", (id, share));
                    }),
                    // Saved to be named: the diary comes forward on it, wherever the pencil was.
                    inspect: Box::new(move |id| {
                        show_main(&inspect);
                        let _ = inspect.emit("inspect", id);
                    }),
                },
            );
            let (asleep, awake) = (Arc::clone(&core), Arc::clone(&core));
            power::watch(power::Hooks {
                sleep: Box::new(move || asleep.save_recording_now()),
                wake: Box::new(move || awake.ask_sync(true)),
            });
            // In the Dock or not, as set on this computer.
            if !core.state().prefs.show_in_dock {
                system::apply_dock(app.handle(), false);
            }
            // The hotkey's presses and releases, handled in the order they came on one thread.
            let (presses, pressed) = std::sync::mpsc::channel::<bool>();
            let pressing = Arc::clone(&core);
            std::thread::spawn(move || {
                for down in pressed {
                    if down {
                        pressing.hotkey_down();
                    } else {
                        pressing.hotkey_up();
                    }
                }
            });
            app.manage(Hotkey(std::sync::Mutex::new(presses)));
            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                let shortcuts = app.global_shortcut();
                core.take_hotkey(|keys| shortcuts.register(keys).is_ok());
            }
            let windows = Windows::new(app.handle(), core.state().prefs.show_in_menu_bar)?;
            app.manage(windows);
            #[cfg(target_os = "macos")]
            windows::close_panel_on_other_clicks(app.handle());
            core.start();
            app.manage(core);
            #[cfg(debug_assertions)]
            app.manage(self_test::Plan(std::sync::Mutex::new(
                self_test::from_args(app.handle()),
            )));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Focused(_) = event {
                let app = window.app_handle();
                if let (Some(windows), Some(core)) =
                    (app.try_state::<Windows>(), app.try_state::<Arc<Core>>())
                {
                    windows.set_active(app, app_is_active(app), &core.state());
                }
            }
            // The panel is a menu bar's panel: it goes when something else is clicked.
            if window.label() == "panel" && matches!(event, WindowEvent::Focused(false)) {
                windows::close_panel(window.app_handle());
            }
            if window.label() != "main" {
                return;
            }
            match event {
                // Closing the window does not quit: the app stays, so a recording can always
                // be started, and the player in the window's web view keeps playing.
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                WindowEvent::Focused(true) => {
                    if let Some(core) = window.try_state::<Arc<Core>>() {
                        core.ask_sync(true);
                    }
                }
                _ => {}
            }
        });
    builder
        .invoke_handler(tauri::generate_handler![
            commands::app_state,
            commands::diary_data,
            commands::connect,
            commands::sign_in,
            commands::change_password,
            commands::sign_out,
            commands::toggle_recording,
            commands::stop_recording,
            commands::request_microphone,
            commands::edit_entry,
            commands::delete_entry,
            commands::restore_entry,
            commands::set_tag_color,
            commands::change_settings,
            commands::rename,
            commands::sync_now,
            commands::resend_refused,
            commands::audio_source,
            commands::api,
            commands::microphones,
            commands::choose_microphone,
            commands::choose_cache,
            commands::remove_older_copies,
            commands::prepare_audio,
            commands::save_audio,
            commands::set_hotkey,
            commands::take_hotkey,
            commands::open_diary,
            commands::quit,
            commands::panel_drawn,
            commands::share_audio,
            system::show_in_dock,
            system::show_in_menu_bar,
            system::login_item,
            system::open_at_login,
            system::default_microphone,
            system::global_hotkey_available,
            #[cfg(debug_assertions)]
            self_test::debug_page,
            #[cfg(debug_assertions)]
            self_test::debug_log,
            #[cfg(debug_assertions)]
            self_test::debug_show,
            #[cfg(debug_assertions)]
            self_test::self_test_plan,
            #[cfg(debug_assertions)]
            self_test::self_test_hide,
            #[cfg(debug_assertions)]
            self_test::self_test_done,
        ])
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|app, event| match event {
            // A recording in progress is saved before the app goes.
            // ⌘Q, the Dock's Quit, logging out and shutting down arrive as `Exit` only; the
            // app's own quit as `ExitRequested` first. Saving twice does nothing the second time.
            RunEvent::ExitRequested { .. } | RunEvent::Exit => {
                if let Some(core) = app.try_state::<Arc<Core>>() {
                    core.save_recording_now();
                }
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show_main(app),
            _ => {}
        });
}
