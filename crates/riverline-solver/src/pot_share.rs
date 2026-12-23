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
        edge: 0.1217, seat: 0.0648, raiser: 0.0205,
        hand: [[
            0.637, 0.114, 0.070, 0.045, 0.018, 0.003, -0.005, -0.015, -0.019, -0.017, -0.010, 0.000, 0.014,
            0.050, 0.412, 0.093, 0.062, 0.041, 0.022, 0.008, -0.001, -0.005, -0.004, 0.001, 0.012, 0.026,
            0.009, 0.032, 0.247, 0.082, 0.050, 0.031, 0.017, 0.008, 0.004, 0.004, 0.009, 0.019, 0.033,
            -0.014, 0.002, 0.022, 0.136, 0.063, 0.039, 0.025, 0.015, 0.010, 0.010, 0.014, 0.024, 0.038,
            -0.036, -0.016, -0.005, 0.010, 0.052, 0.052, 0.029, 0.019, 0.013, 0.013, 0.017, 0.026, 0.039,
            -0.050, -0.033, -0.021, -0.012, 0.000, 0.005, 0.040, 0.022, 0.015, 0.014, 0.018, 0.026, 0.039,
            -0.060, -0.044, -0.033, -0.024, -0.019, -0.009, -0.013, 0.032, 0.016, 0.016, 0.018, 0.026, 0.038,
            -0.066, -0.050, -0.039, -0.031, -0.026, -0.022, -0.014, -0.021, 0.029, 0.016, 0.018, 0.025, 0.037,
            -0.067, -0.052, -0.042, -0.034, -0.029, -0.026, -0.024, -0.016, -0.009, 0.025, 0.021, 0.025, 0.036,
            -0.064, -0.049, -0.039, -0.032, -0.028, -0.025, -0.024, -0.022, -0.013, 0.003, 0.031, 0.028, 0.038,
            -0.056, -0.042, -0.032, -0.025, -0.022, -0.019, -0.018, -0.017, -0.015, -0.006, 0.018, 0.039, 0.041,
            -0.043, -0.029, -0.020, -0.014, -0.011, -0.009, -0.008, -0.008, -0.007, -0.003, 0.007, 0.049, 0.055,
            -0.025, -0.012, -0.003, 0.002, 0.005, 0.006, 0.006, 0.006, 0.007, 0.009, 0.014, 0.027, 0.073,
        ], [
            0.579, 0.077, 0.053, 0.030, 0.004, -0.014, -0.023, -0.032, -0.037, -0.036, -0.031, -0.022, -0.011,
            0.029, 0.345, 0.060, 0.046, 0.026, 0.006, -0.006, -0.016, -0.020, -0.020, -0.017, -0.008, 0.004,
            0.001, 0.017, 0.176, 0.051, 0.036, 0.018, 0.005, -0.003, -0.008, -0.008, -0.004, 0.004, 0.016,
            -0.022, -0.001, 0.013, 0.067, 0.036, 0.029, 0.015, 0.007, 0.002, 0.001, 0.005, 0.013, 0.025,
            -0.047, -0.022, -0.002, 0.008, -0.009, 0.027, 0.023, 0.014, 0.009, 0.009, 0.012, 0.020, 0.032,
            -0.065, -0.041, -0.020, -0.003, 0.005, -0.044, 0.019, 0.021, 0.015, 0.014, 0.018, 0.026, 0.038,
            -0.077, -0.054, -0.034, -0.017, -0.002, 0.004, -0.053, 0.016, 0.020, 0.020, 0.023, 0.031, 0.042,
            -0.087, -0.064, -0.044, -0.027, -0.012, 0.001, 0.006, -0.051, 0.018, 0.025, 0.028, 0.035, 0.047,
            -0.092, -0.069, -0.049, -0.033, -0.018, -0.005, 0.007, 0.013, -0.031, 0.021, 0.035, 0.041, 0.052,
            -0.093, -0.070, -0.050, -0.034, -0.019, -0.007, 0.006, 0.018, 0.024, -0.014, 0.033, 0.049, 0.059,
            -0.090, -0.067, -0.047, -0.031, -0.017, -0.004, 0.008, 0.020, 0.033, 0.040, 0.004, 0.048, 0.068,
            -0.082, -0.059, -0.040, -0.023, -0.009, 0.003, 0.015, 0.027, 0.040, 0.054, 0.063, 0.038, 0.071,
            -0.070, -0.047, -0.028, -0.012, 0.002, 0.015, 0.026, 0.038, 0.051, 0.065, 0.081, 0.093, 0.061,
        ]],
    };

#[rustfmt::skip]
static DEEP: Depth = Depth {
        edge: 0.5517, seat: 0.0851, raiser: 0.0175,
        hand: [[
            0.748, 0.058, 0.039, 0.016, -0.005, -0.016, -0.019, -0.020, -0.014, -0.002, 0.018, 0.044, 0.078,
            -0.006, 0.436, 0.050, 0.038, 0.018, 0.002, -0.005, -0.008, -0.005, 0.005, 0.019, 0.042, 0.069,
            -0.020, -0.008, 0.218, 0.046, 0.035, 0.017, 0.005, 0.003, 0.004, 0.010, 0.022, 0.043, 0.067,
            -0.048, -0.015, -0.006, 0.077, 0.039, 0.035, 0.021, 0.015, 0.012, 0.016, 0.026, 0.044, 0.067,
            -0.073, -0.042, -0.016, -0.010, -0.009, 0.035, 0.034, 0.023, 0.017, 0.022, 0.029, 0.043, 0.063,
            -0.093, -0.066, -0.037, -0.009, -0.008, -0.046, 0.034, 0.040, 0.028, 0.028, 0.032, 0.046, 0.063,
            -0.103, -0.078, -0.056, -0.030, -0.006, -0.007, -0.046, 0.039, 0.042, 0.038, 0.039, 0.049, 0.063,
            -0.110, -0.087, -0.065, -0.043, -0.021, 0.002, 0.001, -0.028, 0.046, 0.052, 0.049, 0.056, 0.067,
            -0.109, -0.089, -0.070, -0.051, -0.032, -0.011, 0.011, 0.012, 0.013, 0.050, 0.066, 0.063, 0.073,
            -0.104, -0.085, -0.069, -0.053, -0.036, -0.018, 0.001, 0.024, 0.023, 0.054, 0.068, 0.080, 0.083,
            -0.088, -0.075, -0.061, -0.048, -0.034, -0.019, -0.002, 0.017, 0.042, 0.039, 0.098, 0.082, 0.097,
            -0.071, -0.059, -0.048, -0.037, -0.026, -0.013, 0.001, 0.017, 0.036, 0.061, 0.061, 0.155, 0.101,
            -0.047, -0.036, -0.028, -0.020, -0.012, -0.002, 0.010, 0.024, 0.040, 0.061, 0.085, 0.089, 0.196,
        ], [
            0.506, 0.053, 0.022, 0.006, -0.021, -0.035, -0.046, -0.053, -0.055, -0.047, -0.047, -0.035, -0.021,
            -0.035, 0.286, 0.053, 0.037, 0.014, -0.010, -0.022, -0.029, -0.033, -0.031, -0.027, -0.015, -0.002,
            -0.067, -0.027, 0.121, 0.051, 0.031, 0.015, 0.001, -0.006, -0.010, -0.010, -0.006, 0.004, 0.017,
            -0.088, -0.048, -0.012, 0.014, 0.047, 0.038, 0.024, 0.015, 0.009, 0.008, 0.013, 0.021, 0.034,
            -0.112, -0.071, -0.031, 0.002, -0.069, 0.049, 0.043, 0.033, 0.025, 0.025, 0.028, 0.035, 0.047,
            -0.131, -0.090, -0.050, -0.013, 0.017, -0.106, 0.053, 0.051, 0.042, 0.040, 0.042, 0.049, 0.060,
            -0.142, -0.102, -0.065, -0.029, 0.005, 0.033, -0.110, 0.061, 0.058, 0.056, 0.057, 0.062, 0.073,
            -0.151, -0.111, -0.074, -0.039, -0.007, 0.025, 0.053, -0.109, 0.073, 0.071, 0.071, 0.076, 0.086,
            -0.154, -0.115, -0.079, -0.045, -0.014, 0.017, 0.048, 0.077, -0.077, 0.080, 0.091, 0.092, 0.099,
            -0.154, -0.115, -0.080, -0.047, -0.016, 0.014, 0.044, 0.074, 0.101, -0.051, 0.103, 0.111, 0.115,
            -0.148, -0.110, -0.076, -0.044, -0.014, 0.015, 0.044, 0.074, 0.105, 0.134, -0.020, 0.122, 0.134,
            -0.137, -0.101, -0.068, -0.036, -0.007, 0.021, 0.049, 0.078, 0.108, 0.139, 0.169, 0.044, 0.148,
            -0.123, -0.087, -0.055, -0.025, 0.004, 0.031, 0.059, 0.086, 0.115, 0.146, 0.179, 0.211, 0.095,
        ]],
    };
