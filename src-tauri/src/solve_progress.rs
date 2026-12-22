//! How far the running solve has come, for the screen to ask about.
//!
//! A flop solve runs a fixed number of passes, so its share done is exact. A turn solve stops once
//! it is accurate enough, so its length is predicted from how fast the accuracy figure is falling
//! and the share shown never goes backwards.

use serde::Serialize;
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveProgress {
    /// Share done, 0 to 1.
    pub fraction: f64,
    /// Time left in seconds; absent until there is enough to go on.
    pub seconds_left: Option<f64>,
}

#[derive(Default)]
pub struct ProgressSlot(Mutex<Option<SolveProgress>>);

impl ProgressSlot {
    pub fn read(&self) -> Option<SolveProgress> {
        self.0.lock().ok().and_then(|slot| *slot)
    }

    pub fn set(&self, progress: Option<SolveProgress>) {
        if let Ok(mut slot) = self.0.lock() {
            *slot = progress;
        }
    }
}

/// Passes a typical turn solve needs, used until two accuracy checks give a trend.
const TYPICAL_PASSES: u32 = 300;
/// Nothing to say about time before this many passes.
const PASSES_BEFORE_ETA: u32 = 20;

pub struct Estimator {
    max_passes: u32,
    target: f64,
    checks: [Option<(u32, f64)>; 2],
    fraction: f64,
}

impl Estimator {
    pub fn new(max_passes: u32, target: f64) -> Self {
        Self { max_passes, target, checks: [None, None], fraction: 0.0 }
    }

    pub fn record_check(&mut self, passes: u32, accuracy: f64) {
        if accuracy.is_finite() && accuracy > 0.0 {
            self.checks = [self.checks[1], Some((passes, accuracy))];
        }
    }

    /// The pass count the solve is expected to stop at.
    fn expected_passes(&self, done: u32) -> u32 {
        let guess = match self.checks {
            [Some((i1, e1)), Some((i2, e2))] if e2 < e1 && i2 > i1 && self.target > 0.0 => {
                // Accuracy falls roughly as a power of the pass count.
                let power = ((e1 / e2).ln() / (i2 as f64 / i1 as f64).ln()).clamp(0.8, 2.5);
                (i2 as f64 * (e2 / self.target).powf(1.0 / power)).ceil() as u32
            }
            _ => TYPICAL_PASSES,
        };
        guess.max(done + 10).min(self.max_passes.max(done))
    }

    pub fn update(&mut self, done: u32, elapsed_seconds: f64) -> SolveProgress {
        let expected = self.expected_passes(done).max(1);
        self.fraction = self.fraction.max((done as f64 / expected as f64).min(0.98));
        let seconds_left = (done >= PASSES_BEFORE_ETA)
            .then(|| elapsed_seconds / done as f64 * expected.saturating_sub(done) as f64);
        SolveProgress { fraction: self.fraction, seconds_left }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn predicts_the_stop_from_two_checks_and_never_goes_backwards() {
        let mut e = Estimator::new(500, 0.3);
        let early = e.update(10, 0.5);
        assert!(early.seconds_left.is_none());
        e.record_check(100, 2.4);
        e.record_check(200, 0.8);
        // Falling as i^-1.58 from 0.8 at 200 reaches 0.3 near pass 372.
        let p = e.update(200, 10.0);
        assert!((p.fraction - 200.0 / 373.0).abs() < 0.01, "{p:?}");
        assert!((p.seconds_left.unwrap() - 8.6).abs() < 0.2, "{p:?}");
        // A worse check raises the estimate, but the share shown holds.
        e.record_check(225, 0.79);
        assert!(e.update(230, 11.5).fraction >= p.fraction);
    }

    #[test]
    fn stays_inside_the_pass_cap() {
        let mut e = Estimator::new(120, 0.3);
        let p = e.update(110, 5.0);
        assert!((p.fraction - 110.0 / 120.0).abs() < 1e-9);
    }
}
