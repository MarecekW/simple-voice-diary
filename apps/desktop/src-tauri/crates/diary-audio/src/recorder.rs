//! Records the chosen microphone (else the system's) into a crash-safe ADTS AAC file: every
//! frame carries its own header, so a file cut off by a crash plays up to its last whole frame.
//!
//! Three threads: the audio callback only copies the first channel into a lock-free ring;
//! a writer thread converts to 48 kHz mono, measures the level and encodes; a supervisor
//! thread owns the input stream, rebuilds it when the device goes or the system's default
//! changes, and gives up (closing and keeping the file) when that keeps failing.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{DeviceId, ErrorKind, FromSample, SampleFormat, SizedSample, Stream};
use rtrb::{Consumer, Producer, RingBuffer};

use crate::convert::ToFileRate;
use crate::level::Meter;
use crate::sink::{self, AdtsSink, SinkError};
use crate::{FILE_RATE, Quality};

/// After this many restarts in a row the recording is closed and kept as it is.
const MAX_RESTARTS: u32 = 5;
/// A capture that has run this long without a change is no longer "changing all the time".
const CALM: Duration = Duration::from_secs(10);
/// How often the supervisor looks at the system's default input (macOS does not tell cpal).
const POLL: Duration = Duration::from_millis(500);
/// Two seconds at the device's rate: the writer would have to stall that long to lose sound.
const RING_SECONDS: usize = 2;

#[derive(Debug, PartialEq, Eq)]
pub enum StartError {
    /// The microphone is not allowed.
    Permission,
    /// There is no microphone at all.
    NoMicrophone,
    /// The file or the input could not be set up.
    Failed(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Microphone {
    /// Stable across launches; what the settings keep.
    pub id: String,
    pub name: String,
}

/// The microphones the system offers now.
pub fn microphones() -> Vec<Microphone> {
    let Ok(devices) = cpal::default_host().input_devices() else {
        return Vec::new();
    };
    devices.filter_map(|device| described(&device)).collect()
}

/// The microphone the system records with when none is chosen.
pub fn default_microphone() -> Option<Microphone> {
    described(&cpal::default_host().default_input_device()?)
}

fn described(device: &cpal::Device) -> Option<Microphone> {
    Some(Microphone {
        id: device.id().ok()?.to_string(),
        name: device.description().ok()?.name().to_owned(),
    })
}

#[derive(Default)]
struct Shared {
    meter: Mutex<Option<Meter>>,
    frames: AtomicU64,
    /// Samples that never reached the file: the writer fell behind, or a write failed.
    lost: AtomicU64,
    heard: AtomicBool,
}

struct Running {
    control: Sender<Control>,
    supervisor: JoinHandle<()>,
}

enum Control {
    Stop,
    /// The stream of this generation reported that it can no longer deliver. One from a
    /// stream already replaced is no news.
    Lost(u64),
}

enum ToWriter {
    Source { consumer: Consumer<f32>, rate: u32 },
    Finish,
}

#[derive(Default)]
pub struct Recorder {
    running: Mutex<Option<Running>>,
    microphone: Mutex<Option<String>>,
    shared: Arc<Shared>,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Recorder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records from this microphone from the next start on. One that is not connected when a
    /// recording starts is passed over for the system's: a recording is never refused for
    /// want of a particular microphone.
    pub fn use_microphone(&self, id: Option<String>) {
        *lock(&self.microphone) = id;
    }

    pub fn is_recording(&self) -> bool {
        lock(&self.running)
            .as_ref()
            .is_some_and(|r| !r.supervisor.is_finished())
    }

    /// Starts recording into `path`. `on_ended` is called if capture gives up by itself;
    /// what was recorded is in the file by then.
    pub fn start(
        &self,
        path: &Path,
        quality: Quality,
        on_ended: impl FnOnce() + Send + 'static,
    ) -> Result<(), StartError> {
        if !crate::permission::granted() {
            return Err(StartError::Permission);
        }
        let mut running = lock(&self.running);
        if let Some(old) = running.take() {
            let _ = old.control.send(Control::Stop);
            let _ = old.supervisor.join();
        }
        self.shared.frames.store(0, Ordering::Relaxed);
        self.shared.lost.store(0, Ordering::Relaxed);
        self.shared.heard.store(false, Ordering::Relaxed);
        *lock(&self.shared.meter) = Some(Meter::new(FILE_RATE));

        let (control, control_rx) = mpsc::channel();
        let (started, started_rx) = mpsc::channel();
        let shared = Arc::clone(&self.shared);
        let chosen = lock(&self.microphone).clone();
        let events = control.clone();
        let path = path.to_owned();
        let supervisor = std::thread::Builder::new()
            .name("recorder".into())
            .spawn(move || {
                // Opened on this thread, which the recorder owns: an encoder that needs its
                // thread set up a certain way (COM on Windows) never depends on whoever
                // called `start`.
                let out = sink::open(&path, quality);
                supervise(chosen, out, shared, events, control_rx, started, on_ended);
            })
            .map_err(|e| StartError::Failed(e.to_string()))?;
        match started_rx.recv() {
            Ok(Ok(())) => {
                *running = Some(Running {
                    control,
                    supervisor,
                });
                Ok(())
            }
            Ok(Err(e)) => {
                let _ = supervisor.join();
                Err(e)
            }
            Err(_) => Err(StartError::Failed("the recorder stopped at once".into())),
        }
    }

    /// Ends the recording and closes the file. Returns the seconds of audio written.
    pub fn stop(&self) -> f64 {
        if let Some(running) = lock(&self.running).take() {
            let _ = running.control.send(Control::Stop);
            let _ = running.supervisor.join();
        }
        *lock(&self.shared.meter) = None;
        self.shared.frames.load(Ordering::Relaxed) as f64 / f64::from(FILE_RATE)
    }

    /// The input level now, 0 to 1 (see [`Meter::level`]); 0 when not recording.
    pub fn level(&self) -> f32 {
        lock(&self.shared.meter).as_mut().map_or(0.0, Meter::level)
    }

    /// Seconds written so far.
    pub fn seconds(&self) -> f64 {
        self.shared.frames.load(Ordering::Relaxed) as f64 / f64::from(FILE_RATE)
    }

    /// Whether anything but digital silence has come in: a blocked microphone (Windows'
    /// privacy switch) delivers exact zeros.
    pub fn heard_anything(&self) -> bool {
        self.shared.heard.load(Ordering::Relaxed)
    }

    /// Samples that never reached the file (never expected; counted so it is not silent).
    pub fn lost(&self) -> u64 {
        self.shared.lost.load(Ordering::Relaxed)
    }
}

struct Capture {
    _stream: Stream,
    generation: u64,
    /// The system default this capture follows, when it was not built on a chosen device.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    default: Option<DeviceId>,
}

fn open_capture(
    chosen: Option<&str>,
    generation: u64,
    events: &Sender<Control>,
    shared: &Arc<Shared>,
) -> Result<(Capture, Consumer<f32>, u32), StartError> {
    let host = cpal::default_host();
    let picked = chosen
        .and_then(|id| id.parse::<DeviceId>().ok())
        .and_then(|id| host.device_by_id(&id));
    let (device, default) = match picked {
        Some(device) => (device, None),
        None => {
            let device = host
                .default_input_device()
                .ok_or(StartError::NoMicrophone)?;
            let id = device.id().ok();
            (device, id)
        }
    };
    let supported = device
        .default_input_config()
        .map_err(|e| StartError::Failed(e.to_string()))?;
    let rate = supported.sample_rate();
    let channels = usize::from(supported.channels()).max(1);
    let (producer, consumer) = RingBuffer::new(rate as usize * RING_SECONDS);
    let config = supported.config();
    let lost = events.clone();
    let on_error = move |error: cpal::Error| match error.kind() {
        ErrorKind::DeviceNotAvailable
        | ErrorKind::StreamInvalidated
        | ErrorKind::BackendError
        | ErrorKind::PermissionDenied => {
            let _ = lost.send(Control::Lost(generation));
        }
        // Rerouted by the system (WASAPI), or a glitch: the stream goes on.
        _ => {}
    };
    let counts = Arc::clone(shared);
    let stream = match supported.sample_format() {
        SampleFormat::F32 => build::<f32>(&device, config, channels, producer, counts, on_error),
        SampleFormat::F64 => build::<f64>(&device, config, channels, producer, counts, on_error),
        SampleFormat::I16 => build::<i16>(&device, config, channels, producer, counts, on_error),
        SampleFormat::I32 => build::<i32>(&device, config, channels, producer, counts, on_error),
        SampleFormat::U16 => build::<u16>(&device, config, channels, producer, counts, on_error),
        SampleFormat::I8 => build::<i8>(&device, config, channels, producer, counts, on_error),
        SampleFormat::U8 => build::<u8>(&device, config, channels, producer, counts, on_error),
        other => Err(StartError::Failed(format!("sample format {other}"))),
    }?;
    stream.play().map_err(|e| match e.kind() {
        ErrorKind::PermissionDenied => StartError::Permission,
        _ => StartError::Failed(e.to_string()),
    })?;
    Ok((
        Capture {
            _stream: stream,
            generation,
            default,
        },
        consumer,
        rate,
    ))
}

/// The audio callback's whole work: the first channel only (an audio interface has its
/// microphone input there), into the ring. Nothing here waits or allocates.
fn copy_first_channel<T>(data: &[T], channels: usize, ring: &mut Producer<f32>, shared: &Shared)
where
    T: SizedSample,
    f32: FromSample<T>,
{
    for frame in data.chunks(channels) {
        let sample: f32 = frame[0].to_sample();
        if ring.push(sample).is_err() {
            shared.lost.fetch_add(1, Ordering::Relaxed);
        }
    }
}

fn build<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    channels: usize,
    mut producer: Producer<f32>,
    shared: Arc<Shared>,
    on_error: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<Stream, StartError>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    device
        .build_input_stream::<T, _, _>(
            config,
            move |data: &[T], _| copy_first_channel(data, channels, &mut producer, &shared),
            on_error,
            None,
        )
        .map_err(|e| match e.kind() {
            ErrorKind::PermissionDenied => StartError::Permission,
            _ => StartError::Failed(e.to_string()),
        })
}

fn supervise(
    chosen: Option<String>,
    out: Result<Box<dyn AdtsSink>, SinkError>,
    shared: Arc<Shared>,
    events: Sender<Control>,
    control: Receiver<Control>,
    started: Sender<Result<(), StartError>>,
    on_ended: impl FnOnce(),
) {
    let out = match out {
        Ok(out) => out,
        Err(e) => {
            let _ = started.send(Err(StartError::Failed(e.0)));
            return;
        }
    };
    let mut generation = 0;
    let (capture, consumer, rate) =
        match open_capture(chosen.as_deref(), generation, &events, &shared) {
            Ok(opened) => opened,
            Err(e) => {
                let _ = out.close();
                let _ = started.send(Err(e));
                return;
            }
        };
    let (to_writer, writer_rx) = mpsc::channel();
    let writer_shared = Arc::clone(&shared);
    let writer = std::thread::Builder::new()
        .name("recorder-writer".into())
        .spawn(move || write(out, writer_rx, &writer_shared));
    let Ok(writer) = writer else {
        let _ = started.send(Err(StartError::Failed("no writer thread".into())));
        return;
    };
    let _ = to_writer.send(ToWriter::Source { consumer, rate });
    let _ = started.send(Ok(()));

    let mut capture = Some(capture);
    let mut last_start = Instant::now();
    let mut restarts = 0;
    let mut gave_up = false;
    loop {
        let restart = match control.recv_timeout(POLL) {
            Ok(Control::Stop) | Err(RecvTimeoutError::Disconnected) => break,
            Ok(Control::Lost(of)) => capture.as_ref().is_some_and(|c| c.generation == of),
            Err(RecvTimeoutError::Timeout) => default_changed(capture.as_ref()),
        };
        if !restart {
            continue;
        }
        if last_start.elapsed() > CALM {
            restarts = 0;
        }
        restarts += 1;
        // The old stream stops before the new one starts: never two writers into one file.
        capture = None;
        generation += 1;
        let reopened = (restarts <= MAX_RESTARTS)
            .then(|| open_capture(chosen.as_deref(), generation, &events, &shared).ok())
            .flatten();
        match reopened {
            Some((fresh, consumer, rate)) => {
                capture = Some(fresh);
                last_start = Instant::now();
                let _ = to_writer.send(ToWriter::Source { consumer, rate });
            }
            None => {
                gave_up = true;
                break;
            }
        }
    }
    drop(capture);
    let _ = to_writer.send(ToWriter::Finish);
    let _ = writer.join();
    if gave_up {
        on_ended();
    }
}

#[cfg(target_os = "macos")]
fn default_changed(capture: Option<&Capture>) -> bool {
    let Some(followed) = capture.and_then(|c| c.default.as_ref()) else {
        return false;
    };
    let now = cpal::default_host()
        .default_input_device()
        .and_then(|d| d.id().ok());
    now.is_some_and(|now| &now != followed)
}

/// Windows and the Linux sound servers move a stream on the default device by themselves.
#[cfg(not(target_os = "macos"))]
fn default_changed(_capture: Option<&Capture>) -> bool {
    false
}

fn write(mut out: Box<dyn AdtsSink>, messages: Receiver<ToWriter>, shared: &Shared) {
    let mut current: Option<(Consumer<f32>, ToFileRate)> = None;
    let mut converted = Vec::new();
    let emit = |converted: &mut Vec<f32>, out: &mut Box<dyn AdtsSink>| {
        if converted.is_empty() {
            return;
        }
        if !shared.heard.load(Ordering::Relaxed) && converted.iter().any(|s| *s != 0.0) {
            shared.heard.store(true, Ordering::Relaxed);
        }
        if let Some(meter) = lock(&shared.meter).as_mut() {
            meter.measure(converted);
        }
        // One piece lost to a failed write is counted; the recording goes on.
        let counter = if out.write(converted).is_ok() {
            &shared.frames
        } else {
            &shared.lost
        };
        counter.fetch_add(converted.len() as u64, Ordering::Relaxed);
        converted.clear();
    };
    let drain = |source: &mut (Consumer<f32>, ToFileRate), converted: &mut Vec<f32>| -> bool {
        let available = source.0.slots();
        if available == 0 {
            return false;
        }
        if let Ok(chunk) = source.0.read_chunk(available) {
            let (first, second) = chunk.as_slices();
            source.1.push(first, converted);
            source.1.push(second, converted);
            chunk.commit_all();
        }
        true
    };
    loop {
        let wrote = match current.as_mut() {
            Some(source) => drain(source, &mut converted),
            None => false,
        };
        emit(&mut converted, &mut out);
        let message = if wrote {
            messages.try_recv().ok()
        } else {
            match messages.recv_timeout(Duration::from_millis(10)) {
                Ok(message) => Some(message),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => Some(ToWriter::Finish),
            }
        };
        let Some(message) = message else { continue };
        if let Some(mut old) = current.take() {
            while drain(&mut old, &mut converted) {}
            old.1.finish(&mut converted);
            emit(&mut converted, &mut out);
        }
        match message {
            ToWriter::Source { consumer, rate } => match ToFileRate::new(rate) {
                Ok(convert) => current = Some((consumer, convert)),
                // A rate the resampler refuses: nothing more is written from this input.
                Err(_) => current = None,
            },
            ToWriter::Finish => break,
        }
    }
    let _ = out.close();
}

#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod tests {
    use super::*;

    fn tone(rate: u32, seconds: f32) -> Consumer<f32> {
        let n = (rate as f32 * seconds) as usize;
        let (mut producer, consumer) = RingBuffer::new(n);
        for i in 0..n {
            let t = i as f32 / rate as f32;
            let _ = producer.push(0.4 * (2.0 * std::f32::consts::PI * 1000.0 * t).sin());
        }
        consumer
    }

    /// A device change mid-recording: a second input at another rate goes on into the same
    /// file, which then holds both, at the right length.
    #[test]
    fn a_new_input_at_another_rate_continues_the_same_file() {
        let path = std::env::temp_dir().join(format!("recorder-{}.aac", std::process::id()));
        let out = sink::open(&path, Quality::Voice).unwrap();
        let shared = Shared::default();
        *lock(&shared.meter) = Some(Meter::new(FILE_RATE));
        let (to_writer, messages) = mpsc::channel();
        to_writer
            .send(ToWriter::Source {
                consumer: tone(44_100, 1.0),
                rate: 44_100,
            })
            .unwrap();
        to_writer
            .send(ToWriter::Source {
                consumer: tone(48_000, 1.0),
                rate: 48_000,
            })
            .unwrap();
        to_writer.send(ToWriter::Finish).unwrap();
        write(out, messages, &shared);

        let written = shared.frames.load(Ordering::Relaxed) as f64 / f64::from(FILE_RATE);
        assert!((written - 2.0).abs() < 0.01, "wrote {written} s");
        assert!(shared.heard.load(Ordering::Relaxed));
        assert!(lock(&shared.meter).as_mut().unwrap().level() > 0.5);
        let probe = std::process::Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
            ])
            .arg(&path)
            .output()
            .unwrap();
        let seconds: f64 = String::from_utf8_lossy(&probe.stdout)
            .trim()
            .parse()
            .unwrap();
        assert!((seconds - 2.0).abs() < 0.1, "file {seconds} s");
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_full_ring_counts_what_it_could_not_take() {
        let shared = Shared::default();
        let (mut ring, _reader) = RingBuffer::<f32>::new(4);
        // Six stereo frames: the first channel of each is taken, two do not fit.
        let data = [0.5_f32; 12];
        copy_first_channel(&data, 2, &mut ring, &shared);
        assert_eq!(shared.lost.load(Ordering::Relaxed), 2);
    }

    /// Run by hand (`cargo test -- --ignored`): records two seconds from the real microphone
    /// when this process may use it; never asks.
    #[test]
    #[ignore]
    fn live_microphone() {
        if !crate::permission::granted() {
            eprintln!(
                "microphone not granted to this process: {:?}",
                crate::permission::status()
            );
            return;
        }
        eprintln!("microphones: {:?}", microphones());
        let path = std::env::temp_dir().join("recorder-live.aac");
        let recorder = Recorder::new();
        recorder.start(&path, Quality::Voice, || {}).unwrap();
        std::thread::sleep(Duration::from_secs(2));
        eprintln!("level {}", recorder.level());
        let seconds = recorder.stop();
        eprintln!(
            "recorded {seconds} s, heard {}, lost {}",
            recorder.heard_anything(),
            recorder.lost()
        );
        assert!(seconds > 1.5);
    }
}
