//! Recording: REC starts a hands-free recording and the next press saves it; the hotkey held
//! records until let go; a recording under one second saves nothing; the marker is written before
//! the microphone opens.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use diary_audio::Quality;
use diary_sync::rules::{
    CaptureFileInfo, CaptureMarker, RecoveryInput, RecoveryStep, plan_recovery,
};
use diary_sync::{LocalAction, NewEntry};
use serde::Deserialize;
use ts_rs::TS;

use super::files::{Files, modified_ms, size};
use super::state::{Hint, Recording};
use super::{Core, lock, util};

/// A minute of audio in either quality, with room to spare. Below this, recording is refused.
const MIN_FREE_BYTES: u64 = 2 * 1024 * 1024;
/// A recording shorter than this is a slip, not an entry.
const MIN_SECONDS: f64 = 1.0;
/// A hotkey held at least this long is "hold to record"; shorter is "start, hands-free".
const HOLD: Duration = Duration::from_millis(600);
/// How long before the server's longest recording a recording stops (as on the phone).
const LENGTH_MARGIN_SECONDS: u64 = 5 * 60;
const WATCH_EVERY: Duration = Duration::from_secs(10);
const LEVEL_EVERY: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Ending {
    Save,
    /// Saves and opens the entry, to be named (the pencil).
    SaveAndName,
    Discard,
}

impl Core {
    /// REC, the menu-bar item: starts a hands-free recording, or stops and saves the one
    /// that is running.
    pub fn toggle_recording(self: &Arc<Self>) -> Option<String> {
        if lock(&self.inner).starting {
            return None;
        }
        if lock(&self.inner).recording.is_none() {
            self.start_recording();
            None
        } else {
            self.stop_recording(Ending::Save, true)
        }
    }

    /// The global hotkey went down: as REC. Remembered, to tell a hold from a press.
    pub fn hotkey_down(self: &Arc<Self>) {
        let recording = lock(&self.inner).recording.is_some();
        if recording {
            lock(&self.inner).hotkey_down_at = None;
            self.stop_recording(Ending::Save, true);
        } else {
            lock(&self.inner).hotkey_down_at = Some(Instant::now());
            self.start_recording();
        }
    }

    /// The global hotkey came up: a hold ends the recording; a short press leaves it running.
    pub fn hotkey_up(self: &Arc<Self>) {
        let held = {
            let mut inner = lock(&self.inner);
            let Some(down) = inner.hotkey_down_at.take() else {
                return;
            };
            // Counted from when recording began too: opening a Bluetooth microphone can take
            // most of a second, which is no part of a hold.
            let began = inner.recording.as_ref().map(|(_, began)| *began);
            began.map(|began| down.max(began).elapsed())
        };
        if held.is_some_and(|held| held >= HOLD) {
            self.stop_recording(Ending::Save, true);
        }
    }

    pub fn start_recording(self: &Arc<Self>) {
        {
            // Checked and claimed under one lock: two presses at once open one recording.
            let mut inner = lock(&self.inner);
            if inner.recording.is_some() || inner.starting {
                return;
            }
            inner.starting = true;
        }
        self.update(|state| state.starting = true);
        self.start_claimed();
        lock(&self.inner).starting = false;
        self.update(|state| state.starting = false);
    }

    fn start_claimed(self: &Arc<Self>) {
        // Said, not passed over in silence: the hotkey and the menu bar ask from anywhere.
        let Some(session) = self.session().filter(|s| !s.must_change_password) else {
            return self.say(Hint::SignInFirst);
        };
        // A refused microphone gives silence on macOS, not an error: asked before every start.
        self.refresh_permission();
        if !diary_audio::permission::granted() {
            if diary_audio::permission::status() == diary_audio::permission::Permission::NotAsked {
                // Asked now, by the system's dialog. Nothing is recorded around it: a key held
                // through the dialog must not start a recording nobody is speaking into yet.
                let core = Arc::clone(self);
                diary_audio::permission::request(move |granted| {
                    core.refresh_permission();
                    core.say(if granted {
                        Hint::AllowedPressAgain
                    } else {
                        Hint::PermissionDenied
                    });
                });
            } else {
                self.say(Hint::PermissionDenied);
            }
            return;
        }
        if util::free_bytes(&self.files.captures).is_some_and(|free| free < MIN_FREE_BYTES) {
            return self.say(Hint::LowStorage);
        }
        let marker = CaptureMarker {
            entry_id: util::new_id(),
            started_at: util::iso_now(),
            time_zone: util::time_zone(),
            owner: session.database_key(),
        };
        // Written BEFORE recording starts: if the app dies from here on, the next launch
        // knows there is a recording to recover, when it began and whose it is.
        if self.files.add_marker(&marker).is_err() {
            return self.say(Hint::Failed);
        }
        let path = self.files.capture(&marker.entry_id);
        let weak = Arc::downgrade(self);
        let hifi = self.prefs().hifi;
        let quality = if hifi { Quality::HiFi } else { Quality::Voice };
        let started = self.recorder.start(&path, quality, move || {
            if let Some(core) = weak.upgrade() {
                core.recording_ended_by_itself();
            }
        });
        if let Err(error) = started {
            self.files.forget_marker(&marker.entry_id);
            let _ = std::fs::remove_file(&path);
            return self.say(match error {
                diary_audio::StartError::Permission => Hint::PermissionDenied,
                _ => Hint::Failed,
            });
        }
        let entry_id = marker.entry_id.clone();
        lock(&self.inner).recording = Some((marker, Instant::now()));
        *lock(&self.awake) = keepawake::Builder::default()
            .idle(true)
            .reason("Recording")
            .app_name("Simple Voice Diary")
            .create()
            .ok();
        self.say(Hint::None);
        self.update(|state| {
            state.recording = Some(Recording {
                entry_id: entry_id.clone(),
                started_at_ms: util::now_ms(),
                hifi,
            });
        });
        self.watch_capture(entry_id, &session.limits);
    }

    /// Ends the recording. Returns the saved entry's id when it was kept.
    pub fn stop_recording(self: &Arc<Self>, ending: Ending, and_sync: bool) -> Option<String> {
        let (marker, began) = {
            let mut inner = lock(&self.inner);
            // A stop pressed while the microphone is still opening waits for it, then stops.
            while inner.starting {
                drop(inner);
                std::thread::sleep(Duration::from_millis(20));
                inner = lock(&self.inner);
            }
            inner.recording.take()?
        };
        let written = self.recorder.stop();
        *lock(&self.awake) = None;
        self.update(|state| state.recording = None);
        // A slip is told by the clock, as on the phone, not by how much audio arrived: an
        // input that was slow to start, or fell silent, must not get a real recording deleted.
        let held = began.elapsed().as_secs_f64();
        let seconds = if written > 0.0 { written } else { held };
        if ending == Ending::Discard || held < MIN_SECONDS {
            // Discarded means gone: there is no way back.
            let _ = std::fs::remove_file(self.files.capture(&marker.entry_id));
            self.files.forget_marker(&marker.entry_id);
            self.say(if ending == Ending::Discard {
                Hint::Discarded
            } else {
                Hint::TooShort
            });
            self.sign_out_if_waiting();
            return None;
        }
        if !self.save_capture(&marker, (seconds * 1000.0) as i64) {
            self.say(Hint::Failed);
            return None;
        }
        self.say(Hint::Saved);
        if self.sign_out_if_waiting() {
            return None;
        }
        if ending == Ending::SaveAndName {
            (self.events.inspect)(marker.entry_id.clone());
        }
        if and_sync {
            self.ask_sync(true);
        }
        Some(marker.entry_id)
    }

    /// Ends a recording in progress and saves it: before quitting, sleeping or signing out.
    /// Nothing is sent: none of the three can wait for an upload, and the next sync sends it.
    pub fn save_recording_now(self: &Arc<Self>) {
        if lock(&self.inner).recording.is_some() {
            self.stop_recording(Ending::Save, false);
        }
    }

    /// The recorder gave up by itself (the input kept changing). What it captured is kept.
    fn recording_ended_by_itself(self: &Arc<Self>) {
        let Some((marker, began)) = lock(&self.inner).recording.take() else {
            return;
        };
        *lock(&self.awake) = None;
        self.update(|state| state.recording = None);
        // What reached the file, as a stop counts it; the clock only if nothing did.
        let written = self.recorder.seconds();
        let ms = if written > 0.0 {
            (written * 1000.0) as i64
        } else {
            began.elapsed().as_millis() as i64
        };
        let saved = self.save_capture(&marker, ms);
        self.say(if saved {
            Hint::EndedSaved
        } else {
            Hint::Failed
        });
        if !self.sign_out_if_waiting() {
            self.ask_sync(true);
        }
    }

    /// Watches a recording while it runs. It stops, saved, just under the server's upload
    /// limit or five minutes before its longest recording: one larger or longer would be
    /// refused and would wait here for ever. It stops, saved, if the microphone is no
    /// longer allowed. And it sends the level to the meter.
    fn watch_capture(self: &Arc<Self>, entry_id: String, limits: &diary_api::Limits) {
        let most = (limits.max_upload_mb as f64 * 1_048_576.0 * 0.95) as u64;
        let longest = limits
            .max_recording_seconds
            .saturating_sub(LENGTH_MARGIN_SECONDS)
            .max(60);
        let core = Arc::clone(self);
        let file = self.files.capture(&entry_id);
        std::thread::spawn(move || {
            let mut checked = Instant::now();
            let mut silence_told = false;
            loop {
                std::thread::sleep(LEVEL_EVERY);
                let began = match &lock(&core.inner).recording {
                    Some((marker, began)) if marker.entry_id == entry_id => *began,
                    _ => return,
                };
                (core.events.level)(core.recorder.level());
                if cfg!(target_os = "windows")
                    && !silence_told
                    && began.elapsed() > Duration::from_secs(1)
                    && !core.recorder.heard_anything()
                {
                    // Recording goes on: it may only be a very quiet room.
                    silence_told = true;
                    core.say(Hint::MicrophoneSilent);
                }
                if checked.elapsed() < WATCH_EVERY {
                    continue;
                }
                checked = Instant::now();
                // When saving fails the display says so, and nothing here says otherwise.
                if !diary_audio::permission::granted() {
                    if core.stop_recording(Ending::Save, true).is_some() {
                        core.say(Hint::PermissionDenied);
                    }
                    return;
                }
                if size(&file) >= most || began.elapsed().as_secs() >= longest {
                    if core.stop_recording(Ending::Save, true).is_some() {
                        core.say(Hint::EndedSaved);
                    }
                    return;
                }
            }
        });
    }

    /// Turns a finished capture file into an entry with audio, and says whether there was
    /// anything to make an entry of. On a failure the file and its marker stay, and the next
    /// launch recovers the recording.
    fn save_capture(&self, marker: &CaptureMarker, duration_ms: i64) -> bool {
        let file = self.files.capture(&marker.entry_id);
        if size(&file) == 0 {
            self.files.forget_marker(&marker.entry_id);
            return false;
        }
        if self.session().map(|s| s.database_key()).as_deref() != Some(marker.owner.as_str()) {
            return false;
        }
        // 1. The entry. Once this is committed the recording is part of the diary.
        let created = self.engine.apply(LocalAction::CreateEntry(NewEntry {
            id: marker.entry_id.clone(),
            pinned_at: marker.started_at.clone(),
            pinned_tz: marker.time_zone.clone(),
            recorded_at: marker.started_at.clone(),
            recorded_tz: marker.time_zone.clone(),
            title: None,
            note: None,
            tags: None,
        }));
        if created.is_err() {
            return false;
        }
        self.files.forget_marker(&marker.entry_id);
        // 2. Its audio record. If the app dies between 1 and 2, recovery finishes the job.
        self.record_audio(&marker.entry_id, duration_ms)
    }

    fn record_audio(&self, entry_id: &str, duration_ms: i64) -> bool {
        let Some(hash) = util::sha256(&self.files.capture(entry_id)) else {
            return false;
        };
        self.engine
            .apply(LocalAction::AudioRecorded {
                entry_id: entry_id.into(),
                sha256: hash,
                duration_ms,
            })
            .is_ok()
    }

    /// Runs at every launch and sign-in. Finishes whatever an interruption left half-done
    /// for the account that is signed in. It never deletes audio and never takes in a
    /// recording that is not this account's.
    pub(super) fn recover(&self) {
        let Some(session) = self.session() else {
            return;
        };
        let Ok(local) = self.engine.snapshot() else {
            return;
        };
        let files: Vec<CaptureFileInfo> = Files::ids_in(&self.files.captures, ".aac")
            .into_iter()
            .map(|(entry_id, path)| CaptureFileInfo {
                entry_id,
                size: size(&path),
                modified_at: modified_ms(&path),
            })
            .collect();
        let markers = self.files.markers();
        let busy: HashSet<String> = lock(&self.inner)
            .recording
            .iter()
            .map(|(marker, _)| marker.entry_id.clone())
            .collect();
        let entries: HashMap<String, String> = local
            .entries
            .iter()
            .map(|e| (e.id.clone(), e.recorded_at.clone()))
            .collect();
        let audio_ids: HashSet<String> = local.audio.iter().map(|a| a.entry_id.clone()).collect();
        let owner = session.database_key();
        let steps = plan_recovery(&RecoveryInput {
            files: &files,
            markers: &markers,
            owner: &owner,
            entries: &entries,
            audio_ids: &audio_ids,
            busy: &busy,
        });
        for step in steps {
            match step {
                RecoveryStep::RemoveEmpty { entry_id } => {
                    let _ = std::fs::remove_file(self.files.capture(&entry_id));
                }
                RecoveryStep::ForgetMarker { entry_id } => self.files.forget_marker(&entry_id),
                RecoveryStep::Adopt {
                    marker,
                    estimated_ms,
                } => {
                    self.save_capture(&marker, estimated_ms);
                }
                RecoveryStep::FinishAudio {
                    entry_id,
                    estimated_ms,
                } => {
                    self.record_audio(&entry_id, estimated_ms);
                }
            }
        }
    }

    /// Asks for the microphone now: the system's dialog, once.
    pub fn request_microphone(self: &Arc<Self>) {
        let core = Arc::clone(self);
        diary_audio::permission::request(move |_| core.refresh_permission());
    }
}
