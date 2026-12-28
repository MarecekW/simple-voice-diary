//! Where converted sound goes: each system's own AAC encoder, writing ADTS frame by frame,
//! so a file cut off by a crash plays up to its last whole frame.

use std::path::Path;

use crate::Quality;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

#[derive(Debug)]
pub struct SinkError(pub String);

impl std::fmt::Display for SinkError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SinkError {}

/// Takes mono float samples at [`crate::FILE_RATE`] and writes them as ADTS AAC.
pub trait AdtsSink: Send {
    fn write(&mut self, samples: &[f32]) -> Result<(), SinkError>;
    /// Encodes what is still buffered and closes the file.
    fn close(self: Box<Self>) -> Result<(), SinkError>;
}

/// Creates (or replaces) `path` and returns the system's encoder writing to it.
pub fn open(path: &Path, quality: Quality) -> Result<Box<dyn AdtsSink>, SinkError> {
    #[cfg(target_os = "macos")]
    return macos::ExtAudioFileSink::create(path, quality)
        .map(|sink| Box::new(sink) as Box<dyn AdtsSink>);
    #[cfg(target_os = "linux")]
    return linux::GstSink::create(path, quality).map(|sink| Box::new(sink) as Box<dyn AdtsSink>);
    #[cfg(target_os = "windows")]
    return windows::MediaFoundationSink::create(path, quality)
        .map(|sink| Box::new(sink) as Box<dyn AdtsSink>);
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = (path, quality);
        Err(SinkError("no AAC encoder on this system yet".into()))
    }
}
