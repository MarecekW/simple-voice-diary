//! Media Foundation's AAC encoder on Windows. It takes 16-bit PCM and gives raw AAC frames,
//! which are framed as ADTS here and flushed one by one. Its lowest bit rate is 96 kbps.
//! Windows "N" editions ship without it; creating it then fails and the app says so.

use std::fs::File;
use std::io::Write;
use std::mem::ManuallyDrop;
use std::path::Path;

use windows::Win32::Media::MediaFoundation::{
    AACMFTEncoder, IMFMediaType, IMFSample, IMFTransform, MF_E_NOTACCEPTING,
    MF_E_TRANSFORM_NEED_MORE_INPUT, MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION,
    MF_MT_AAC_PAYLOAD_TYPE, MF_MT_AUDIO_AVG_BYTES_PER_SECOND, MF_MT_AUDIO_BITS_PER_SAMPLE,
    MF_MT_AUDIO_BLOCK_ALIGNMENT, MF_MT_AUDIO_NUM_CHANNELS, MF_MT_AUDIO_SAMPLES_PER_SECOND,
    MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE, MF_VERSION, MFAudioFormat_AAC, MFAudioFormat_PCM,
    MFCreateMediaType, MFCreateMemoryBuffer, MFCreateSample, MFMediaType_Audio, MFSTARTUP_NOSOCKET,
    MFStartup, MFT_MESSAGE_COMMAND_DRAIN, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,
    MFT_MESSAGE_NOTIFY_END_OF_STREAM, MFT_MESSAGE_NOTIFY_START_OF_STREAM, MFT_OUTPUT_DATA_BUFFER,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
};

use super::{AdtsSink, SinkError};
use crate::{FILE_RATE, Quality, adts};

/// The lowest and the highest rate the encoder offers: 96 and 192 kbps.
fn bytes_per_second(quality: Quality) -> u32 {
    match quality {
        Quality::Voice => 12_000,
        Quality::HiFi => 24_000,
    }
}

/// AAC-LC, level 2: what the encoder expects for 48 kHz mono.
const AAC_LC_LEVEL_2: u32 = 0x29;
/// 100-nanosecond units in a second, Media Foundation's clock.
const HNS: i64 = 10_000_000;

pub struct MediaFoundationSink {
    encoder: IMFTransform,
    file: File,
    output_size: u32,
    /// Samples given to the encoder so far, for each sample's time.
    fed: i64,
}

// The encoder lives in COM's multithreaded apartment, where any thread that joined it may
// call it: the sink is made on the recorder's own thread and used on its writer's, and each
// joins the apartment before its first call (`join_apartment`).
unsafe impl Send for MediaFoundationSink {}

thread_local! {
    static JOINED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn join_apartment() {
    JOINED.with(|joined| {
        if !joined.get() {
            // SAFETY: joining the multithreaded apartment; a repeat only adds a reference.
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            joined.set(true);
        }
    });
}

/// Started once for the life of the app; it is never stopped, as the app may record again.
fn start_media_foundation() -> Result<(), SinkError> {
    static STARTED: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
    STARTED
        // SAFETY: called once, before any other Media Foundation call.
        .get_or_init(|| {
            unsafe { MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET) }.map_err(|e| e.to_string())
        })
        .clone()
        .map_err(|e| SinkError(format!("start Media Foundation: {e}")))
}

fn fail(what: &str) -> impl FnOnce(windows::core::Error) -> SinkError + '_ {
    move |e| SinkError(format!("{what}: {e}"))
}

fn media_type(subtype: &windows::core::GUID) -> windows::core::Result<IMFMediaType> {
    // SAFETY: plain Media Foundation calls on a type this function owns.
    unsafe {
        let kind = MFCreateMediaType()?;
        kind.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        kind.SetGUID(&MF_MT_SUBTYPE, subtype)?;
        kind.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        kind.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, FILE_RATE)?;
        kind.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 1)?;
        Ok(kind)
    }
}

impl MediaFoundationSink {
    pub fn create(path: &Path, quality: Quality) -> Result<Self, SinkError> {
        join_apartment();
        start_media_foundation()?;
        // SAFETY: plain Media Foundation calls on objects this function owns.
        unsafe {
            let encoder: IMFTransform =
                CoCreateInstance(&AACMFTEncoder, None, CLSCTX_INPROC_SERVER).map_err(fail(
                    "no AAC encoder (Windows N needs the Media Feature Pack)",
                ))?;
            let output = media_type(&MFAudioFormat_AAC).map_err(fail("output type"))?;
            output
                .SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bytes_per_second(quality))
                .map_err(fail("bit rate"))?;
            output
                .SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0)
                .map_err(fail("raw frames"))?;
            output
                .SetUINT32(&MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, AAC_LC_LEVEL_2)
                .map_err(fail("profile"))?;
            encoder
                .SetOutputType(0, &output, 0)
                .map_err(fail("set the output type"))?;
            let input = media_type(&MFAudioFormat_PCM).map_err(fail("input type"))?;
            input
                .SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 2)
                .map_err(fail("block alignment"))?;
            input
                .SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, FILE_RATE * 2)
                .map_err(fail("input rate"))?;
            encoder
                .SetInputType(0, &input, 0)
                .map_err(fail("set the input type"))?;
            encoder
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
                .map_err(fail("begin"))?;
            encoder
                .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)
                .map_err(fail("start"))?;
            let output_size = encoder
                .GetOutputStreamInfo(0)
                .map_err(fail("output size"))?
                .cbSize
                .max(4096);
            let file =
                File::create(path).map_err(|e| SinkError(format!("create the file: {e}")))?;
            Ok(Self {
                encoder,
                file,
                output_size,
                fed: 0,
            })
        }
    }

    fn input_sample(&mut self, samples: &[f32]) -> windows::core::Result<IMFSample> {
        let bytes: Vec<u8> = samples
            .iter()
            .flat_map(|s| ((s.clamp(-1.0, 1.0) * f32::from(i16::MAX)) as i16).to_le_bytes())
            .collect();
        // SAFETY: the buffer is locked while it is written and holds `bytes.len()` bytes.
        unsafe {
            let buffer = MFCreateMemoryBuffer(bytes.len() as u32)?;
            let mut data = std::ptr::null_mut();
            buffer.Lock(&mut data, None, None)?;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), data, bytes.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes.len() as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            let count = samples.len() as i64;
            sample.SetSampleTime(self.fed * HNS / i64::from(FILE_RATE))?;
            sample.SetSampleDuration(count * HNS / i64::from(FILE_RATE))?;
            self.fed += count;
            Ok(sample)
        }
    }

    /// Takes every frame the encoder has ready and appends it to the file.
    fn take_frames(&mut self) -> Result<(), SinkError> {
        loop {
            // SAFETY: the output sample is ours; the structure's fields are released below.
            unsafe {
                let buffer = MFCreateMemoryBuffer(self.output_size).map_err(fail("buffer"))?;
                let sample = MFCreateSample().map_err(fail("sample"))?;
                sample.AddBuffer(&buffer).map_err(fail("add buffer"))?;
                let mut outputs = [MFT_OUTPUT_DATA_BUFFER {
                    dwStreamID: 0,
                    pSample: ManuallyDrop::new(Some(sample)),
                    dwStatus: 0,
                    pEvents: ManuallyDrop::new(None),
                }];
                let mut status = 0;
                let result = self.encoder.ProcessOutput(0, &mut outputs, &mut status);
                let [output] = outputs;
                drop(ManuallyDrop::into_inner(output.pEvents));
                let sample = ManuallyDrop::into_inner(output.pSample);
                match result {
                    Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(()),
                    Err(e) => return Err(SinkError(format!("encode: {e}"))),
                    Ok(()) => {}
                }
                let Some(sample) = sample else { continue };
                let contiguous = sample.ConvertToContiguousBuffer().map_err(fail("frame"))?;
                let mut data = std::ptr::null_mut();
                let mut length = 0;
                contiguous
                    .Lock(&mut data, None, Some(&mut length))
                    .map_err(fail("read frame"))?;
                let frame = std::slice::from_raw_parts(data, length as usize).to_vec();
                contiguous.Unlock().map_err(fail("unlock"))?;
                self.append(&frame)?;
            }
        }
    }

    fn append(&mut self, frame: &[u8]) -> Result<(), SinkError> {
        if frame.is_empty() {
            return Ok(());
        }
        let write = |file: &mut File| -> std::io::Result<()> {
            file.write_all(&adts::header(frame.len()))?;
            file.write_all(frame)?;
            file.flush()
        };
        write(&mut self.file).map_err(|e| SinkError(format!("write: {e}")))
    }
}

impl AdtsSink for MediaFoundationSink {
    fn write(&mut self, samples: &[f32]) -> Result<(), SinkError> {
        if samples.is_empty() {
            return Ok(());
        }
        join_apartment();
        let sample = self.input_sample(samples).map_err(fail("input"))?;
        // SAFETY: the sample is a valid input of the type set at creation.
        let fed = unsafe { self.encoder.ProcessInput(0, &sample, 0) };
        match fed {
            Err(e) if e.code() == MF_E_NOTACCEPTING => {
                self.take_frames()?;
                // SAFETY: as above, after the encoder emptied its output.
                unsafe { self.encoder.ProcessInput(0, &sample, 0) }.map_err(fail("input"))?;
            }
            other => other.map_err(fail("input"))?,
        }
        self.take_frames()
    }

    fn close(mut self: Box<Self>) -> Result<(), SinkError> {
        join_apartment();
        // SAFETY: end-of-stream and drain are the encoder's own messages for its last frames.
        unsafe {
            let _ = self
                .encoder
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
            let _ = self.encoder.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0);
        }
        self.take_frames()?;
        self.file
            .sync_all()
            .map_err(|e| SinkError(format!("close: {e}")))
    }
}
