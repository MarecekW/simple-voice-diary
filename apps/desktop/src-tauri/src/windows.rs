//! The window beside the diary: the menu-bar mark with its panel. The mark follows the core's
//! state, and a recording refused from elsewhere brings the diary forward to say why.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::core::state::{AppState, Hint};

/// What the mark and the diary follow besides the core's state.
#[derive(Default)]
pub struct Following {
    /// One of the app's windows has the focus.
    active: bool,
    recording: bool,
    hint: Option<Hint>,
}

pub struct Windows {
    tray: Option<TrayIcon>,
    following: Mutex<Following>,
    /// The panel's page has drawn once (a hidden web view draws nothing until it is shown).
    pub panel_drawn: AtomicBool,
    /// When the panel last went because something else was clicked.
    panel_closed_at: Mutex<Option<Instant>>,
    /// The press on the mark now under way closes the panel rather than opening it.
    mark_closes: AtomicBool,
}

/// A press on the mark also counts as a click elsewhere (the system's menu bar is not the
/// app's), which closes the panel before the mark hears of it: a close this recent was
/// that same press.
const SAME_PRESS: Duration = Duration::from_millis(400);

const PANEL_WIDTH: f64 = 300.0;
const PANEL_HEIGHT: f64 = 290.0;
/// The room between the menu bar and the panel, as the system leaves under its own.
const PANEL_GAP: f64 = 6.0;

/// Why a recording could not start, which needs the user: said in the diary's display.
const REFUSED: [Hint; 4] = [
    Hint::PermissionDenied,
    Hint::SignInFirst,
    Hint::LowStorage,
    Hint::Failed,
];

fn page(name: &str) -> WebviewUrl {
    WebviewUrl::App(format!("index.html?window={name}").into())
}

fn panel(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window("panel") {
        return Ok(window);
    }
    // See-through, so that the panel's own rounded plate is its shape, as the system's
    // menu-bar windows are (the shadow follows what is drawn).
    // On the Mac it never takes the focus, as the system's menu-bar windows: opening it
    // leaves whatever app is in front in front, and its keys still take the first click.
    WebviewWindowBuilder::new(app, "panel", page("panel"))
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .focusable(!cfg!(target_os = "macos"))
        .accept_first_mouse(true)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()
}

fn mark(recording: bool) -> Option<Image<'static>> {
    if recording {
        Some(filled_record_mark())
    } else {
        Image::from_bytes(include_bytes!("../icons/tray.png"))
            .ok()
            .map(Image::to_owned)
    }
}

/// The mark while a recording runs: a filled round mark in a ring, drawn here so it is a
/// template image like the other.
fn filled_record_mark() -> Image<'static> {
    const SIDE: u32 = 36;
    let mut rgba = vec![0u8; (SIDE * SIDE * 4) as usize];
    let centre = SIDE as f32 / 2.0;
    for y in 0..SIDE {
        for x in 0..SIDE {
            let distance =
                ((x as f32 + 0.5 - centre).powi(2) + (y as f32 + 0.5 - centre).powi(2)).sqrt();
            let ring = (13.5..=16.0).contains(&distance);
            let dot = distance <= 10.0;
            if ring || dot {
                let i = ((y * SIDE + x) * 4) as usize;
                rgba[i + 3] = 255;
            }
        }
    }
    Image::new_owned(rgba, SIDE, SIDE)
}

impl Windows {
    pub fn new(app: &AppHandle, show_in_menu_bar: bool) -> tauri::Result<Self> {
        panel(app)?;
        let tray = TrayIconBuilder::with_id("mark")
            .icon(mark(false).ok_or(tauri::Error::InvalidIcon(std::io::Error::other("tray")))?)
            .icon_as_template(true)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state,
                    rect,
                    ..
                } = event
                {
                    let app = tray.app_handle();
                    match button_state {
                        MouseButtonState::Down => mark_pressed(app),
                        MouseButtonState::Up => toggle_panel(app, rect),
                    }
                }
            });
        let tray = linux_menu(app, tray)?.build(app)?;
        tray.set_visible(show_in_menu_bar)?;
        Ok(Self {
            tray: Some(tray),
            following: Mutex::new(Following::default()),
            panel_drawn: AtomicBool::new(false),
            panel_closed_at: Mutex::new(None),
            mark_closes: AtomicBool::new(false),
        })
    }

    /// The app came to the front or went behind another.
    pub fn set_active(&self, app: &AppHandle, active: bool, state: &AppState) {
        self.lock().active = active;
        self.follow(app, state);
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Following> {
        self.following.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Changes the mark after any change of the core's state. A recording refused from
    /// elsewhere (the hotkey) while the app is behind brings the diary forward, whose display
    /// says why, unless the panel is open and says it.
    pub fn follow(&self, app: &AppHandle, state: &AppState) {
        let recording = state.recording.is_some();
        // Decided under the lock, done on the main thread without waiting for it: a tray or
        // window call from another thread waits for the main thread, which may itself be
        // waiting, for this lock (a focus change) or for a recording to finish starting (quit,
        // sleep).
        let (mark_changed, bring_forward) = {
            let mut following = self.lock();
            let changed = recording != following.recording;
            following.recording = recording;
            let new_hint = following.hint != Some(state.hint);
            following.hint = Some(state.hint);
            (
                changed,
                new_hint && REFUSED.contains(&state.hint) && !following.active,
            )
        };
        let tray = self.tray.clone();
        let in_menu_bar = state.prefs.show_in_menu_bar;
        let app = app.clone();
        let _ = app.clone().run_on_main_thread(move || {
            if let Some(tray) = tray {
                if mark_changed {
                    let _ = tray.set_icon(mark(recording));
                    let _ = tray.set_icon_as_template(true);
                }
                let _ = tray.set_visible(in_menu_bar);
            }
            let panel_open = app
                .get_webview_window("panel")
                .is_some_and(|panel| panel.is_visible().unwrap_or(false));
            if bring_forward && !panel_open {
                crate::show_main(&app);
            }
        });
    }
}

/// Closes the panel because something other than the mark was clicked, or it lost the focus.
pub fn close_panel(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window("panel")
        && panel.is_visible().unwrap_or(false)
    {
        let _ = panel.hide();
        if let Some(windows) = app.try_state::<Windows>() {
            *windows
                .panel_closed_at
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        }
    }
}

/// The mark is pressed: whether this press closes the panel is settled now, while the
/// panel is still open or has only just been closed by the same press.
fn mark_pressed(app: &AppHandle) {
    let Some(windows) = app.try_state::<Windows>() else {
        return;
    };
    let open = app
        .get_webview_window("panel")
        .is_some_and(|panel| panel.is_visible().unwrap_or(false));
    let just_closed = windows
        .panel_closed_at
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some_and(|at| at.elapsed() < SAME_PRESS);
    windows
        .mark_closes
        .store(open || just_closed, Ordering::Relaxed);
}

fn toggle_panel(app: &AppHandle, mark: tauri::Rect) {
    let Some(window) = app.get_webview_window("panel") else {
        return;
    };
    let Some(windows) = app.try_state::<Windows>() else {
        return;
    };
    let closes = windows.mark_closes.swap(false, Ordering::Relaxed);
    if window.is_visible().unwrap_or(false) {
        // Until its page has drawn once, a shown panel is still invisible (its window is
        // see-through): a second click then waits for it rather than closing it unseen.
        if windows.panel_drawn.load(Ordering::Relaxed) {
            let _ = window.hide();
        }
        return;
    }
    if closes {
        return;
    }
    place_panel(app, &window, mark);
    let _ = window.show();
    // Elsewhere the panel closes when it loses the focus, so it must have it.
    #[cfg(not(target_os = "macos"))]
    let _ = window.set_focus();
}

/// Puts the panel under the mark, centred on it and kept on the mark's screen.
///
/// On the Mac a window is placed in points, and pixels are converted with the scale of the
/// screen the window was last on, so the panel is placed in the points of the mark's screen.
/// The mark's pixels do not say which screen that is: the pointer, which is on the mark, does.
#[cfg(target_os = "macos")]
fn place_panel(app: &AppHandle, window: &WebviewWindow, mark: tauri::Rect) {
    use tauri::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize};
    let Some(top) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.size().to_logical::<f64>(m.scale_factor()).height)
    else {
        return;
    };
    // AppKit counts from the bottom of the main screen, the windows from its top.
    let pointer = objc2_app_kit::NSEvent::mouseLocation();
    let (px, py) = (pointer.x, top - pointer.y);
    let screens = app.available_monitors().unwrap_or_default();
    let Some((scale, left, right)) = screens.iter().find_map(|screen| {
        let scale = screen.scale_factor();
        let origin: LogicalPosition<f64> = screen.position().to_logical(scale);
        let extent: LogicalSize<f64> = screen.size().to_logical(scale);
        (px >= origin.x
            && px < origin.x + extent.width
            && py >= origin.y
            && py < origin.y + extent.height)
            .then_some((scale, origin.x, origin.x + extent.width))
    }) else {
        return;
    };
    // The mark comes in the pixels of its own screen.
    let at: PhysicalPosition<f64> = mark.position.to_physical(scale);
    let size: PhysicalSize<f64> = mark.size.to_physical(scale);
    let panel: LogicalSize<f64> = window
        .outer_size()
        .map(|s| s.to_logical(window.scale_factor().unwrap_or(scale)))
        .unwrap_or(LogicalSize::new(PANEL_WIDTH, PANEL_HEIGHT));
    let middle = (at.x + size.width / 2.0) / scale;
    let x = (middle - panel.width / 2.0).clamp(left, (right - panel.width).max(left));
    let y = (at.y + size.height) / scale + PANEL_GAP;
    let _ = window.set_position(LogicalPosition::new(x, y));
}

/// Puts the panel under the mark, centred on it and kept on the mark's screen, in pixels.
#[cfg(not(target_os = "macos"))]
fn place_panel(app: &AppHandle, window: &WebviewWindow, mark: tauri::Rect) {
    use tauri::{PhysicalPosition, PhysicalSize};
    let scale = window.scale_factor().unwrap_or(1.0);
    let at = mark.position.to_physical::<f64>(scale);
    let size: PhysicalSize<f64> = mark.size.to_physical(scale);
    let panel = window
        .outer_size()
        .map(|s| PhysicalSize::new(f64::from(s.width), f64::from(s.height)))
        .unwrap_or_else(|_| PhysicalSize::new(PANEL_WIDTH * scale, PANEL_HEIGHT * scale));
    let mut x = at.x + size.width / 2.0 - panel.width / 2.0;
    let y = at.y + size.height + PANEL_GAP * scale;
    if let Ok(Some(screen)) =
        app.monitor_from_point(at.x + size.width / 2.0, at.y + size.height / 2.0)
    {
        let left = f64::from(screen.position().x);
        let right = left + f64::from(screen.size().width);
        x = x.clamp(left, (right - panel.width).max(left));
    }
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// The Mac's panel never has the focus, so it cannot close on losing it: a click anywhere
/// else does it, in another app or in the diary window (not on the mark: that is the mark's
/// own toggle, and not in the panel).
#[cfg(target_os = "macos")]
pub fn close_panel_on_other_clicks(app: &AppHandle) {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSEventMask};

    let main = app
        .get_webview_window("main")
        .and_then(|w| w.ns_window().ok())
        .map_or(0, |p| p as usize);
    let mask = NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown;
    let elsewhere = app.clone();
    let other_apps = RcBlock::new(move |_: NonNull<NSEvent>| close_panel(&elsewhere));
    let here = app.clone();
    let this_app = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit hands the monitor a live event, on the main thread.
        let window = MainThreadMarker::new()
            .and_then(|mtm| unsafe { event.as_ref() }.window(mtm))
            .map_or(0, |w| objc2::rc::Retained::as_ptr(&w) as usize);
        if window == main {
            close_panel(&here);
        }
        event.as_ptr()
    });
    // SAFETY: the monitors live as long as the app; their tokens are let go of on purpose.
    unsafe {
        std::mem::forget(NSEvent::addGlobalMonitorForEventsMatchingMask_handler(
            mask,
            &other_apps,
        ));
        std::mem::forget(NSEvent::addLocalMonitorForEventsMatchingMask_handler(
            mask, &this_app,
        ));
    }
}

/// Linux trays give no click and no place, so there the mark has a menu instead of the
/// panel: record, open the diary, quit.
#[cfg(target_os = "linux")]
fn linux_menu(
    app: &AppHandle,
    tray: TrayIconBuilder<tauri::Wry>,
) -> tauri::Result<TrayIconBuilder<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItem};
    let words = crate::words::Words::load();
    let menu = MenuBuilder::new(app)
        .item(&MenuItem::with_id(
            app,
            "record",
            words.get("menubar.record"),
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "open",
            words.get("menubar.open"),
            true,
            None::<&str>,
        )?)
        .separator()
        .item(&MenuItem::with_id(
            app,
            "quit",
            words.get("menu.quit"),
            true,
            None::<&str>,
        )?)
        .build()?;
    Ok(tray
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "record" => {
                if let Some(core) = app.try_state::<std::sync::Arc<crate::core::Core>>() {
                    let core = std::sync::Arc::clone(&core);
                    std::thread::spawn(move || core.toggle_recording());
                }
            }
            "open" => crate::show_main(app),
            "quit" => app.exit(0),
            _ => {}
        }))
}

#[cfg(not(target_os = "linux"))]
fn linux_menu(
    _app: &AppHandle,
    tray: TrayIconBuilder<tauri::Wry>,
) -> tauri::Result<TrayIconBuilder<tauri::Wry>> {
    Ok(tray)
}
