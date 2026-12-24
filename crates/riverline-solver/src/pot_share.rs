//! What a hand collects from a pot that reaches the flop, beyond its equity.
//!
//! Equity is what a hand would win if everyone checked to the river. Played out, position, the lead in
//! the betting and the hand itself move that: a small offsuit hand folds before it gets there, a big
//! pair wins later bets too. The numbers were measured with the app's own flop solver (`src-tauri/
//! examples/realization_check.rs`: random flops, both seats, every hand class) and fitted by
//! `tools/fit_pot_share.py --write`; `docs/SOLVER_PLAN.md` section 3d has the runs and the remaining error.
//!
//! `share = equity + scale * (edge * (equity - even) + own - average of the others)`, where `own` adds up
//! the hand, the seat and the last raise. The corrections cancel between the players, so the pot is
//! shared out in full. A share can exceed the pot: later bets come on top of it.
//!
//! What a hand adds depends on the seat (a small pair that calls out of position against a wide range
//! collects far more than one figure for all spots says) and on the stack behind, so there is a table
//! for each seat at a shallow and at a deep stack, and the stack picks a point between them.
//!
//! Measured with two players. Pots with three use the same numbers, which is an assumption.

use crate::pushfold::NUM_CLASSES;

/// Stack to pot of the two measured groups.
const SHALLOW_SPR: f64 = 4.5;
const DEEP_SPR: f64 = 16.0;

/// Corrections at one stack depth.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Depth {
    /// Stronger hands collect more than their equity, weaker ones less.
    pub edge: f64,
    /// Acting last against acting first.
    pub seat: f64,
    /// Having raised last against not.
    pub raiser: f64,
    /// Per hand class, in the order of `HAND_CLASS_LABELS`, acting first and acting last; each averages
    /// zero over all hands.
    pub hand: [[f64; NUM_CLASSES]; 2],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PotShare {
    pub shallow: &'static Depth,
    pub deep: &'static Depth,
}

impl PotShare {
    pub fn measured() -> Self {
        Self { shallow: &SHALLOW, deep: &DEEP }
    }

    /// The corrections for a stack-to-pot ratio, fading out as the stack does.
    pub fn at(&self, spr: f64) -> Corrections {
        let deep = ((spr / SHALLOW_SPR).ln() / (DEEP_SPR / SHALLOW_SPR).ln()).clamp(0.0, 1.4);
        Corrections { model: *self, deep, scale: (spr / SHALLOW_SPR).clamp(0.0, 1.0).powf(0.15) }
    }
}

/// `PotShare` at one stack depth.
#[derive(Clone, Copy, Debug)]
pub struct Corrections {
    model: PotShare,
    deep: f64,
    pub scale: f64,
}

impl Corrections {
    fn mix(&self, f: impl Fn(&Depth) -> f64) -> f64 {
        f(self.model.shallow) * (1.0 - self.deep) + f(self.model.deep) * self.deep
    }

    pub fn edge(&self) -> f64 {
        self.mix(|d| d.edge)
    }

    /// What every hand of one player adds. `place` counts from 1, the player who acts first after the
    /// flop; `raised` says whether this player raised last, `None` when nobody did.
    pub fn own(&self, place: usize, players: usize, raised: Option<bool>) -> [f64; NUM_CLASSES] {
        let last = (place - 1) as f64 / (players - 1) as f64;
        let raiser = match raised {
            None => 0.0,
            Some(true) => 0.5,
            Some(false) => -0.5 / (players - 1) as f64,
        };
        let flat = self.mix(|d| d.seat * (last - 0.5) + d.raiser * raiser);
        std::array::from_fn(|h| flat + self.mix(|d| d.hand[0][h] * (1.0 - last) + d.hand[1][h] * last))
    }
}

#[rustfmt::skip]
static SHALLOW: Depth = Depth {
        edge: -0.0005, seat: 0.0556, raiser: 0.0239,
        hand: [[
            0.679, 0.107, 0.067, 0.042, 0.021, 0.007, -0.002, -0.012, -0.015, -0.014, -0.008, 0.001, 0.014,
            0.043, 0.468, 0.091, 0.065, 0.046, 0.028, 0.015, 0.006, 0.002, 0.002, 0.007, 0.015, 0.028,
            0.010, 0.031, 0.306, 0.088, 0.058, 0.040, 0.027, 0.018, 0.013, 0.012, 0.016, 0.024, 0.036,
            -0.016, 0.009, 0.028, 0.191, 0.071, 0.050, 0.036, 0.026, 0.020, 0.019, 0.022, 0.029, 0.041,
            -0.036, -0.010, 0.006, 0.018, 0.103, 0.062, 0.040, 0.030, 0.023, 0.022, 0.024, 0.030, 0.041,
            -0.052, -0.029, -0.012, 0.001, 0.010, 0.047, 0.050, 0.032, 0.024, 0.022, 0.023, 0.030, 0.039,
            -0.064, -0.042, -0.026, -0.013, -0.005, -0.000, 0.015, 0.039, 0.023, 0.021, 0.021, 0.026, 0.036,
            -0.072, -0.051, -0.035, -0.023, -0.016, -0.010, -0.008, -0.001, 0.031, 0.017, 0.018, 0.022, 0.031,
            -0.076, -0.055, -0.040, -0.029, -0.022, -0.018, -0.015, -0.014, -0.003, 0.022, 0.016, 0.018, 0.026,
            -0.076, -0.056, -0.041, -0.031, -0.025, -0.021, -0.019, -0.018, -0.017, 0.000, 0.021, 0.015, 0.022,
            -0.071, -0.052, -0.038, -0.029, -0.023, -0.020, -0.018, -0.018, -0.018, -0.017, 0.013, 0.021, 0.020,
            -0.063, -0.044, -0.031, -0.022, -0.017, -0.014, -0.014, -0.014, -0.015, -0.014, -0.013, 0.029, 0.027,
            -0.050, -0.032, -0.019, -0.011, -0.007, -0.005, -0.005, -0.006, -0.007, -0.007, -0.006, -0.003, 0.046,
        ], [
            0.597, 0.085, 0.061, 0.039, 0.017, 0.001, -0.011, -0.020, -0.025, -0.025, -0.022, -0.015, -0.005,
            0.034, 0.394, 0.078, 0.063, 0.044, 0.025, 0.012, 0.002, -0.004, -0.005, -0.003, 0.003, 0.013,
            0.001, 0.030, 0.240, 0.074, 0.058, 0.041, 0.027, 0.018, 0.012, 0.010, 0.011, 0.017, 0.026,
            -0.022, 0.005, 0.029, 0.135, 0.062, 0.053, 0.039, 0.029, 0.022, 0.020, 0.021, 0.026, 0.035,
            -0.041, -0.013, 0.006, 0.024, 0.060, 0.053, 0.045, 0.035, 0.028, 0.025, 0.026, 0.031, 0.039,
            -0.056, -0.030, -0.011, 0.004, 0.017, 0.018, 0.042, 0.039, 0.031, 0.028, 0.028, 0.032, 0.040,
            -0.067, -0.042, -0.024, -0.010, 0.000, 0.010, -0.008, 0.033, 0.032, 0.028, 0.028, 0.031, 0.038,
            -0.076, -0.051, -0.033, -0.019, -0.010, -0.003, 0.004, -0.016, 0.026, 0.026, 0.026, 0.029, 0.036,
            -0.080, -0.056, -0.038, -0.025, -0.016, -0.010, -0.007, -0.001, -0.012, 0.018, 0.025, 0.026, 0.032,
            -0.080, -0.057, -0.039, -0.027, -0.018, -0.013, -0.010, -0.009, -0.005, -0.006, 0.017, 0.025, 0.029,
            -0.077, -0.054, -0.037, -0.025, -0.017, -0.012, -0.010, -0.009, -0.008, -0.004, 0.006, 0.016, 0.027,
            -0.069, -0.047, -0.031, -0.019, -0.012, -0.007, -0.006, -0.005, -0.005, -0.005, -0.001, 0.022, 0.021,
            -0.058, -0.037, -0.021, -0.010, -0.003, 0.001, 0.002, 0.002, 0.002, 0.001, 0.002, 0.008, 0.038,
        ]],
    };

#[rustfmt::skip]
static DEEP: Depth = Depth {
        edge: 0.4289, seat: 0.0714, raiser: 0.0163,
        hand: [[
            0.728, 0.073, 0.048, 0.024, 0.004, -0.008, -0.014, -0.017, -0.014, -0.004, 0.012, 0.034, 0.063,
            0.003, 0.464, 0.067, 0.050, 0.029, 0.013, 0.005, 0.000, -0.000, 0.008, 0.020, 0.040, 0.063,
            -0.013, 0.002, 0.272, 0.064, 0.048, 0.029, 0.018, 0.012, 0.011, 0.016, 0.026, 0.043, 0.064,
            -0.042, -0.005, 0.004, 0.143, 0.055, 0.046, 0.033, 0.024, 0.020, 0.022, 0.031, 0.046, 0.066,
            -0.068, -0.033, -0.005, 0.000, 0.060, 0.050, 0.043, 0.032, 0.025, 0.028, 0.033, 0.045, 0.064,
            -0.088, -0.057, -0.028, -0.001, 0.002, 0.016, 0.046, 0.045, 0.034, 0.033, 0.035, 0.047, 0.062,
            -0.101, -0.072, -0.048, -0.022, 0.001, -0.002, 0.001, 0.047, 0.044, 0.038, 0.039, 0.047, 0.059,
            -0.109, -0.082, -0.059, -0.037, -0.016, 0.005, 0.001, 0.007, 0.047, 0.046, 0.044, 0.050, 0.060,
            -0.112, -0.087, -0.066, -0.046, -0.028, -0.009, 0.009, 0.006, 0.025, 0.045, 0.055, 0.052, 0.061,
            -0.110, -0.086, -0.067, -0.049, -0.033, -0.018, -0.002, 0.016, 0.012, 0.049, 0.057, 0.062, 0.066,
            -0.098, -0.080, -0.062, -0.047, -0.033, -0.020, -0.006, 0.009, 0.028, 0.022, 0.079, 0.064, 0.074,
            -0.085, -0.067, -0.052, -0.039, -0.028, -0.017, -0.005, 0.008, 0.021, 0.040, 0.036, 0.109, 0.077,
            -0.065, -0.048, -0.036, -0.026, -0.017, -0.008, 0.002, 0.012, 0.024, 0.039, 0.057, 0.056, 0.139,
        ], [
            0.513, 0.065, 0.033, 0.018, -0.006, -0.018, -0.030, -0.037, -0.040, -0.033, -0.033, -0.023, -0.010,
            -0.012, 0.321, 0.079, 0.059, 0.038, 0.015, 0.004, -0.004, -0.009, -0.008, -0.004, 0.005, 0.016,
            -0.052, 0.004, 0.172, 0.084, 0.060, 0.045, 0.032, 0.023, 0.018, 0.017, 0.020, 0.028, 0.037,
            -0.071, -0.027, 0.018, 0.067, 0.084, 0.070, 0.056, 0.045, 0.039, 0.037, 0.039, 0.045, 0.054,
            -0.091, -0.048, -0.011, 0.027, -0.011, 0.086, 0.073, 0.062, 0.053, 0.051, 0.051, 0.056, 0.064,
            -0.107, -0.065, -0.029, 0.001, 0.035, -0.051, 0.086, 0.075, 0.065, 0.061, 0.060, 0.064, 0.071,
            -0.118, -0.076, -0.043, -0.014, 0.010, 0.038, -0.068, 0.084, 0.073, 0.068, 0.066, 0.069, 0.075,
            -0.125, -0.085, -0.052, -0.025, -0.002, 0.016, 0.040, -0.072, 0.083, 0.072, 0.070, 0.071, 0.077,
            -0.128, -0.089, -0.057, -0.031, -0.010, 0.007, 0.021, 0.043, -0.053, 0.076, 0.076, 0.074, 0.077,
            -0.127, -0.089, -0.058, -0.034, -0.014, 0.002, 0.015, 0.025, 0.043, -0.026, 0.081, 0.078, 0.078,
            -0.121, -0.085, -0.055, -0.032, -0.014, 0.001, 0.013, 0.023, 0.031, 0.051, 0.003, 0.081, 0.081,
            -0.112, -0.077, -0.049, -0.026, -0.009, 0.004, 0.015, 0.023, 0.031, 0.038, 0.055, 0.033, 0.085,
            -0.099, -0.065, -0.038, -0.017, -0.001, 0.012, 0.021, 0.028, 0.035, 0.041, 0.048, 0.066, 0.063,
        ]],
    };
