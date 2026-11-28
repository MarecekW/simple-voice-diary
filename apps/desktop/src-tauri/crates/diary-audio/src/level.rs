//! The input level for the meter: the sound is cut into moments of 50 ms (the rate the meter reads
//! at) and each keeps its average power on the phone's scale, where −55 dB and below is nothing and
//! 0 dB is full.

use std::collections::VecDeque;

const FLOOR_DB: f32 = -55.0;
/// A meter that fell behind catches up: it shows what is being said now.
const MAX_PENDING: usize = 3;

pub struct Meter {
    moment: usize,
    sum: f32,
    filled: usize,
    pending: VecDeque<f32>,
    last: f32,
}

impl Meter {
    pub fn new(rate: u32) -> Self {
        Self {
            moment: (rate as usize / 20).max(1),
            sum: 0.0,
            filled: 0,
            pending: VecDeque::new(),
            last: 0.0,
        }
    }

    pub fn measure(&mut self, samples: &[f32]) {
        for sample in samples {
            self.sum += sample * sample;
            self.filled += 1;
            if self.filled == self.moment {
                let power = self.sum / self.filled as f32;
                let db = if power > 0.0 {
                    10.0 * power.log10()
                } else {
                    -160.0
                };
                self.pending
                    .push_back(((db - FLOOR_DB) / -FLOOR_DB).clamp(0.0, 1.0));
                self.sum = 0.0;
                self.filled = 0;
            }
        }
        while self.pending.len() > MAX_PENDING {
            self.pending.pop_front();
        }
    }

    /// 0 to 1: the next moment not yet drawn. The sound arrives in pieces larger than a
    /// moment, so a read that finds nothing new repeats the last instead of drawing silence.
    pub fn level(&mut self) -> f32 {
        if let Some(next) = self.pending.pop_front() {
            self.last = next;
        }
        self.last
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silence_is_nothing_and_full_scale_is_full() {
        let mut meter = Meter::new(48_000);
        meter.measure(&[0.0; 2400]);
        assert_eq!(meter.level(), 0.0);
        meter.measure(&[1.0; 2400]);
        assert!((meter.level() - 1.0).abs() < 1e-6);
    }

    #[test]
    fn repeats_the_last_moment_until_a_new_one_arrives() {
        let mut meter = Meter::new(48_000);
        meter.measure(&[0.1; 2400]);
        let first = meter.level();
        assert!(first > 0.0);
        assert_eq!(meter.level(), first);
    }

    #[test]
    fn keeps_only_the_latest_moments() {
        let mut meter = Meter::new(48_000);
        meter.measure(&[0.0; 2400 * 5]);
        meter.measure(&[0.5; 2400]);
        for _ in 0..2 {
            assert_eq!(meter.level(), 0.0);
        }
        assert!(meter.level() > 0.0);
    }
}
