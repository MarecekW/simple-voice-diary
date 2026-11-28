//! Converts the first channel of whatever the microphone delivers to the file's rate. The file's
//! header names one rate; writing the device's own rate under it would play at the wrong pitch.

use audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Indexing, Resampler};

use crate::FILE_RATE;

const CHUNK: usize = 1024;

pub struct ToFileRate {
    resampler: Option<Fft<f32>>,
    pending: Vec<f32>,
}

impl ToFileRate {
    pub fn new(rate: u32) -> Result<Self, String> {
        let resampler = if rate == FILE_RATE {
            None
        } else {
            Some(
                Fft::new(
                    rate as usize,
                    FILE_RATE as usize,
                    CHUNK,
                    1,
                    FixedSync::Input,
                )
                .map_err(|e| e.to_string())?,
            )
        };
        Ok(Self {
            resampler,
            pending: Vec::with_capacity(CHUNK * 2),
        })
    }

    /// Appends to `out` what `samples` give at the file's rate; the remainder waits for more.
    pub fn push(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        let Some(resampler) = self.resampler.as_mut() else {
            out.extend_from_slice(samples);
            return;
        };
        self.pending.extend_from_slice(samples);
        let mut start = 0;
        while self.pending.len() - start >= resampler.input_frames_next() {
            let needed = resampler.input_frames_next();
            let input = &self.pending[start..start + needed];
            if let Ok(adapter) = InterleavedSlice::new(input, 1, needed)
                && let Ok(converted) = resampler.process(&adapter, None)
            {
                out.extend(converted.take_data());
            }
            start += needed;
        }
        self.pending.drain(..start);
    }

    /// Appends what is still waiting, padded to a whole chunk, keeping only its own length.
    pub fn finish(&mut self, out: &mut Vec<f32>) {
        let Some(resampler) = self.resampler.as_mut() else {
            return;
        };
        let left = self.pending.len();
        if left == 0 {
            return;
        }
        let keep = (left as f64 * resampler.resample_ratio()).round() as usize;
        self.pending.resize(resampler.input_frames_next(), 0.0);
        let indexing = Indexing::new().partial_len(left);
        if let Ok(adapter) = InterleavedSlice::new(&self.pending, 1, self.pending.len())
            && let Ok(converted) = resampler.process(&adapter, Some(&indexing))
        {
            out.extend(converted.take_data().into_iter().take(keep));
        }
        self.pending.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rising_crossings(samples: &[f32]) -> usize {
        samples
            .windows(2)
            .filter(|w| w[0] < 0.0 && w[1] >= 0.0)
            .count()
    }

    #[test]
    fn keeps_the_pitch_and_the_length_from_44_1_khz() {
        let rate = 44_100;
        let tone: Vec<f32> = (0..rate * 2)
            .map(|i| (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / rate as f32).sin())
            .collect();
        let mut convert = ToFileRate::new(rate).unwrap();
        let mut out = Vec::new();
        for piece in tone.chunks(441) {
            convert.push(piece, &mut out);
        }
        convert.finish(&mut out);
        let seconds = out.len() as f32 / FILE_RATE as f32;
        assert!((seconds - 2.0).abs() < 0.01, "length {seconds}");
        let middle = &out[FILE_RATE as usize / 2..FILE_RATE as usize * 3 / 2];
        assert!((rising_crossings(middle) as i32 - 1000).abs() <= 2);
    }

    #[test]
    fn passes_the_file_rate_through() {
        let mut convert = ToFileRate::new(FILE_RATE).unwrap();
        let mut out = Vec::new();
        convert.push(&[0.25; 100], &mut out);
        convert.finish(&mut out);
        assert_eq!(out, vec![0.25; 100]);
    }
}
