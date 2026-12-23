//! What a hand collects from a pot that reaches the flop, beyond its equity.
//!
//! Equity is what a hand would win if everyone checked to the river. Played out, position, the lead in
//! the betting and the hand itself move that: a small offsuit hand folds before it gets there, a big
//! pair wins later bets too. The numbers were measured with the app's own flop solver (`src-tauri/
//! examples/realization_check.rs`: random flops, both seats, every hand class) and fitted by
//! least squares; `docs/SOLVER_PLAN.md` section 3d has the runs and the remaining error.
//!
//! `share = equity + scale * (edge * (equity - even) + own - average of the others)`, where `own` adds up
//! the hand, the seat and the last raise. The corrections cancel between the players, so the pot is
//! shared out in full. A share can exceed the pot: later bets come on top of it.
//!
//! Measured with two players. Pots with three use the same numbers, which is an assumption.

use crate::pushfold::NUM_CLASSES;

/// Stack to pot the corrections are stated for.
const REFERENCE_SPR: f64 = 15.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PotShare {
    /// How the corrections grow with the stack behind: `(stack / pot / 15) ^ depth_power`.
    pub depth_power: f64,
    /// Stronger hands collect more than their equity, weaker ones less.
    pub edge: f64,
    /// Acting last against acting first.
    pub seat: f64,
    /// Having raised last against not.
    pub raiser: f64,
    /// Per hand class, in the order of `HAND_CLASS_LABELS`; averages zero over all hands.
    pub hand: &'static [f64; NUM_CLASSES],
}

impl PotShare {
    pub fn measured() -> Self {
        Self { depth_power: 0.15, edge: 0.2, seat: 0.117, raiser: 0.0529, hand: &HAND }
    }

    /// Size of the corrections for a stack-to-pot ratio.
    pub fn scale(&self, spr: f64) -> f64 {
        (spr / REFERENCE_SPR).max(0.0).powf(self.depth_power)
    }

    /// `place` counts from 1, the player who acts first after the flop.
    pub fn seat_edge(&self, place: usize, players: usize) -> f64 {
        self.seat * ((place - 1) as f64 / (players - 1) as f64 - 0.5)
    }

    /// `raised` says whether this player raised last; `None` when nobody did.
    pub fn raiser_edge(&self, raised: Option<bool>, players: usize) -> f64 {
        match raised {
            None => 0.0,
            Some(true) => self.raiser / 2.0,
            Some(false) => -self.raiser / 2.0 / (players - 1) as f64,
        }
    }
}

#[rustfmt::skip]
static HAND: [f64; NUM_CLASSES] = [
    0.678, 0.112, 0.073, 0.071, 0.028, -0.000, 0.006, -0.001, -0.002, 0.008, 0.009, 0.020, 0.030,
    0.047, 0.458, 0.095, 0.090, 0.074, 0.021, 0.011, 0.005, 0.002, 0.008, 0.005, 0.016, 0.018,
    0.003, 0.020, 0.282, 0.096, 0.067, 0.028, 0.012, 0.010, 0.010, 0.009, 0.008, 0.019, 0.017,
    -0.001, 0.013, 0.030, 0.174, 0.071, 0.052, 0.035, 0.030, 0.013, 0.014, 0.018, 0.026, 0.028,
    -0.029, -0.003, 0.006, 0.022, 0.049, 0.054, 0.049, 0.033, 0.015, 0.017, 0.019, 0.020, 0.020,
    -0.072, -0.058, -0.034, -0.011, 0.001, -0.006, 0.052, 0.063, 0.034, 0.028, 0.018, 0.026, 0.027,
    -0.067, -0.062, -0.051, -0.027, -0.011, -0.002, -0.011, 0.067, 0.052, 0.046, 0.032, 0.025, 0.027,
    -0.074, -0.061, -0.055, -0.037, -0.023, -0.004, 0.007, -0.042, 0.085, 0.062, 0.049, 0.044, 0.034,
    -0.073, -0.059, -0.053, -0.049, -0.033, -0.016, 0.001, 0.027, -0.004, 0.063, 0.086, 0.056, 0.045,
    -0.078, -0.056, -0.051, -0.047, -0.044, -0.028, -0.014, 0.007, 0.022, -0.008, 0.098, 0.088, 0.062,
    -0.066, -0.060, -0.050, -0.045, -0.042, -0.038, -0.021, -0.005, 0.018, 0.032, -0.007, 0.091, 0.077,
    -0.062, -0.052, -0.047, -0.043, -0.040, -0.036, -0.033, -0.015, -0.004, 0.020, 0.028, 0.104, 0.084,
    -0.060, -0.050, -0.046, -0.041, -0.039, -0.034, -0.030, -0.026, -0.010, 0.007, 0.019, 0.034, 0.157,
];
