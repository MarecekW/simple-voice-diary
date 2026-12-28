//! The system's encoder writes ADTS that ffmpeg (as the server runs it) decodes without an error,
//! at the right pitch and length, and a file cut mid-frame still decodes to the cut. Needs `ffmpeg`
//! on PATH, as the server's tests do.

use std::path::Path;
use std::process::Command;

use diary_audio::{FILE_RATE, Quality, sink};

fn sine(seconds: f32, hz: f32) -> Vec<f32> {
    let n = (seconds * FILE_RATE as f32) as usize;
    (0..n)
        .map(|i| 0.5 * (2.0 * std::f32::consts::PI * hz * i as f32 / FILE_RATE as f32).sin())
        .collect()
}

/// Decodes with the server's flags; returns the samples and ffmpeg's error output.
fn decode(path: &Path) -> (Vec<f32>, String) {
    let out = Command::new("ffmpeg")
        .args(["-v", "error", "-fflags", "+discardcorrupt", "-i"])
        .arg(path)
        .args(["-f", "f32le", "-ac", "1", "-ar", "48000", "-"])
        .output()
        .expect("ffmpeg runs");
    let samples = out
        .stdout
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    (samples, String::from_utf8_lossy(&out.stderr).into_owned())
}

fn pitch(samples: &[f32]) -> f32 {
    // Rising zero crossings in the middle second, away from the encoder's priming.
    let mid = &samples[FILE_RATE as usize / 2..FILE_RATE as usize * 3 / 2];
    let rising = mid.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
    rising as f32
}

fn write(path: &Path, quality: Quality, samples: &[f32]) {
    let mut out = sink::open(path, quality).expect("the encoder opens");
    // In the pieces a capture delivers, not all at once.
    for piece in samples.chunks(4096) {
        out.write(piece).expect("it encodes");
    }
    out.close().expect("it closes");
}

fn encodes_adts_the_server_can_read(quality: Quality) {
    let dir = std::env::temp_dir().join(format!("diary-audio-{quality:?}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("tone.aac");
    write(&path, quality, &sine(3.0, 1000.0));

    let head = std::fs::read(&path).unwrap();
    assert_eq!(head[0], 0xFF, "starts with an ADTS sync word");
    assert_eq!(head[1] & 0xF0, 0xF0);

    let (samples, errors) = decode(&path);
    assert!(errors.is_empty(), "decodes without errors: {errors}");
    let seconds = samples.len() as f32 / FILE_RATE as f32;
    assert!((seconds - 3.0).abs() < 0.1, "length {seconds}");
    assert!(
        (pitch(&samples) - 1000.0).abs() <= 2.0,
        "pitch {}",
        pitch(&samples)
    );

    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name,sample_rate,channels,bit_rate",
        ])
        .args(["-of", "csv=p=0"])
        .arg(&path)
        .output()
        .unwrap();
    let fields = String::from_utf8_lossy(&probe.stdout).trim().to_owned();
    assert!(fields.starts_with("aac,48000,1"), "stream {fields}");

    // Cut inside a frame, or inside its header, as a crash leaves it: everything before the
    // frame is kept.
    let length_at = |frame: usize| {
        (usize::from(head[frame + 3] & 3) << 11)
            | (usize::from(head[frame + 4]) << 3)
            | usize::from(head[frame + 5] >> 5)
    };
    let mut frame = 0;
    while frame < head.len() * 2 / 3 {
        frame += length_at(frame);
    }
    for into in [3, length_at(frame) / 2] {
        let cut = dir.join("cut.aac");
        std::fs::write(&cut, &head[..frame + into]).unwrap();
        let (kept, errors) = decode(&cut);
        // Part of a header is no frame, and ffmpeg says so; it keeps the rest all the same.
        assert!(
            errors.is_empty() || (into == 3 && errors.contains("Error during demuxing")),
            "cut {into} bytes into a frame: {errors}"
        );
        assert!(kept.len() as f32 / FILE_RATE as f32 > 1.8);
        assert!(
            (pitch(&kept) - 1000.0).abs() <= 2.0,
            "a cut file plays at its own speed: pitch {}",
            pitch(&kept)
        );
    }

    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn encodes_voice_the_server_can_read() {
    encodes_adts_the_server_can_read(Quality::Voice);
}

#[test]
fn encodes_hifi_the_server_can_read() {
    encodes_adts_the_server_can_read(Quality::HiFi);
}

/// Noise that a simple generator gives the same every time: unlike a tone, it makes an encoder
/// use the bits it is allowed.
fn noise(seconds: f32) -> Vec<f32> {
    let mut state: u32 = 1;
    (0..(seconds * FILE_RATE as f32) as usize)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            0.3 * (state as f32 / u32::MAX as f32 * 2.0 - 1.0)
        })
        .collect()
}

#[test]
fn each_quality_has_its_bit_rate() {
    let dir = std::env::temp_dir().join(format!("diary-audio-rate-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // Windows' encoder starts at 96 kbps.
    let voice = if cfg!(target_os = "windows") {
        96.0
    } else {
        64.0
    };
    for (quality, asked) in [(Quality::Voice, voice), (Quality::HiFi, 192.0)] {
        let path = dir.join(format!("{quality:?}.aac"));
        write(&path, quality, &noise(5.0));
        let (samples, errors) = decode(&path);
        assert!(errors.is_empty(), "decodes without errors: {errors}");
        let seconds = samples.len() as f32 / FILE_RATE as f32;
        let kbps = std::fs::metadata(&path).unwrap().len() as f32 * 8.0 / seconds / 1000.0;
        assert!(
            (asked * 0.85..=asked * 1.15).contains(&kbps),
            "{quality:?}: {kbps} kbps, asked for {asked}"
        );
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

/// The app dying mid-recording: the encoder is never closed. What it had written by then
/// decodes cleanly. The last moments may be lost (the encoder holds a frame or two, the
/// system its own buffer): up to about a second, as measured on the Mac.
fn a_recording_never_closed_keeps_what_was_written(quality: Quality) {
    let dir = std::env::temp_dir().join(format!(
        "diary-audio-crash-{quality:?}-{}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("crash.aac");
    let mut out = sink::open(&path, quality).expect("the encoder opens");
    for piece in sine(5.0, 1000.0).chunks(4096) {
        out.write(piece).expect("it encodes");
    }
    std::mem::forget(out);
    // An encoder may still be working in the background.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let seconds = |samples: &[f32]| samples.len() as f32 / FILE_RATE as f32;
    let (samples, errors) = loop {
        std::thread::sleep(std::time::Duration::from_millis(300));
        let (samples, errors) = decode(&path);
        if seconds(&samples) > 3.9 || std::time::Instant::now() > deadline {
            break (samples, errors);
        }
    };
    assert!(errors.is_empty(), "decodes without errors: {errors}");
    let kept = seconds(&samples);
    assert!(kept > 3.9 && kept < 5.2, "kept {kept} s of 5");
    assert!(
        (pitch(&samples) - 1000.0).abs() <= 2.0,
        "an unclosed file plays at its own speed: pitch {}",
        pitch(&samples)
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn voice_never_closed_keeps_what_was_written() {
    a_recording_never_closed_keeps_what_was_written(Quality::Voice);
}

#[test]
fn hifi_never_closed_keeps_what_was_written() {
    a_recording_never_closed_keeps_what_was_written(Quality::HiFi);
}
