//! Recording for the desktop app: microphone in, crash-safe ADTS AAC out (mono, 48 kHz),
//! the format every client uploads.

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
mod adts;
mod convert;
mod level;
pub mod permission;
mod recorder;
pub mod sink;

pub use recorder::{Microphone, Recorder, StartError, default_microphone, microphones};

/// How well a recording is kept. Each system's encoder has its own bit rate for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quality {
    Voice,
    /// For singing and instruments: about 192 kbps.
    HiFi,
}

/// The rate every capture is converted to before it is encoded.
pub const FILE_RATE: u32 = 48_000;
