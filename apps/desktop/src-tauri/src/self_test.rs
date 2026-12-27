//! Debug builds only: `--self-test <report.json>` makes the app check its own playback and write
//! what it found, since a script cannot click the app. Two files are made in the data folder: an
//! ADTS capture from the app's encoder and the `.m4a` the server would store.

use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

pub struct Plan(pub Mutex<Option<SelfTest>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTest {
    adts: String,
    m4a: String,
    #[serde(skip)]
    report: PathBuf,
}

/// The plan if the app was started with `--self-test <report>`.
pub fn from_args(app: &AppHandle) -> Option<SelfTest> {
    let mut args = std::env::args().skip_while(|a| a != "--self-test").skip(1);
    let report = PathBuf::from(args.next()?);
    let dir = app.path().app_local_data_dir().ok()?.join("self-test");
    std::fs::create_dir_all(&dir).ok()?;
    let adts = dir.join("tone.aac");
    let m4a = dir.join("tone.m4a");
    let rate = diary_audio::FILE_RATE as f32;
    let tone: Vec<f32> = (0..(rate * 12.0) as usize)
        .map(|i| 0.3 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / rate).sin())
        .collect();
    let mut sink = diary_audio::sink::open(&adts, diary_audio::Quality::Voice).ok()?;
    sink.write(&tone).ok()?;
    sink.close().ok()?;
    // The server's remux (`ffmpeg` on the developer's PATH).
    let remuxed = Command::new("ffmpeg")
        .args(["-y", "-v", "error", "-fflags", "+discardcorrupt", "-i"])
        .arg(&adts)
        .args(["-c:a", "copy", "-movflags", "+faststart"])
        .arg(&m4a)
        .status()
        .ok()?;
    if !remuxed.success() {
        return None;
    }
    let media = crate::media::MediaServer::start(vec![("self-test", dir)]).ok()?;
    Some(SelfTest {
        adts: media.url("self-test", "tone.aac"),
        m4a: media.url("self-test", "tone.m4a"),
        report,
    })
}

/// `--page <name>`: what to open at launch, for looking at it without clicking (the names are the
/// page's own, in `debug/page.ts`).
#[tauri::command]
pub fn debug_page() -> Option<String> {
    std::env::args().skip_while(|a| a != "--page").nth(1)
}

/// Shows the window beside the diary (`panel`), for a picture of it.
#[tauri::command]
pub fn debug_show(app: AppHandle, label: String) {
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.show();
    }
}

/// The web view's errors, on the app's standard error (a script cannot open its inspector).
#[tauri::command]
pub fn debug_log(message: String) {
    eprintln!("[web] {message}");
}

#[tauri::command]
pub fn self_test_plan(plan: State<'_, Plan>) -> Option<SelfTest> {
    plan.0.lock().ok()?.clone()
}

/// Hides the main window for a while and shows it again: what plays meanwhile is measured.
#[tauri::command]
pub async fn self_test_hide(app: AppHandle, ms: u64) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("no main window")?;
    window.hide().map_err(|e| e.to_string())?;
    tokio_sleep(ms).await;
    window.show().map_err(|e| e.to_string())
}

async fn tokio_sleep(ms: u64) {
    tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_millis(ms)))
        .await
        .ok();
}

#[tauri::command]
pub fn self_test_done(app: AppHandle, plan: State<'_, Plan>, report: serde_json::Value) {
    if let Some(test) = plan.0.lock().ok().and_then(|p| p.clone()) {
        let text = serde_json::to_string_pretty(&report).unwrap_or_default();
        if let Err(error) = std::fs::write(&test.report, text) {
            eprintln!("self-test: the report could not be written: {error}");
        }
    }
    app.exit(0);
}
