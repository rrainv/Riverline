//! Zero-dependency multi-threaded Turn->River DCFR dataset shard generator (`RTSD` v1).
//!
//! Usage (Desktop Ryzen 7 5700X):
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example datagen -- \
//!     --out data/turn_train_shard0.rtsd --spots 50000 --iters 200 --threads 14 --seed-offset 0 --abstraction golden_v1
//!
//! Held-out 400-iter all-48-river evaluation set:
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example datagen -- \
//!     --out data/turn_val_400it.rtsd --spots 2000 --iters 400 --threads 14 --seed-offset 9000000 --allow-val-seeds --abstraction golden_v1

use riverline_solver::river::RiverNodeFlat;
use riverline_solver::turn::{build_canonical_river_branches, build_street_tree, RiverBranchSpec, TurnSolverCore};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

const NUM_COMBOS: usize = 1326;
const RECORD_BYTES: u32 = (4 + 4 + 20 + 4 * NUM_COMBOS * 4) as u32; // 21,244 bytes
/// Solver/averaging version stored in RTSD reserved header bytes [24..28].
/// 0/1 = legacy pre-F5 averaging; 2 = post-F5 true DCFR (`t^gamma`) averaging;
/// 3 = version 2 solved with `--active-union` (combos neither player holds carry
/// best-response values instead of their own average strategy's value).
static SOLVER_VERSION: AtomicU32 = AtomicU32::new(2);

fn solver_version() -> u32 {
    SOLVER_VERSION.load(Ordering::Relaxed)
}

#[derive(Clone, Copy)]
struct SplitMix64(u64);

impl SplitMix64 {
    fn new(seed: u64) -> Self {
        Self(seed)
    }
    #[inline]
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }
    #[inline]
    fn next_f64(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64) * (1.0 / ((1u64 << 53) as f64))
    }
    #[inline]
    fn next_usize(&mut self, bound: usize) -> usize {
        (self.next_u64() as usize) % bound
    }
}

#[inline]
fn combo_idx_1326(c0: u8, c1: u8) -> usize {
    let (a, b) = if c0 < c1 { (c0 as usize, c1 as usize) } else { (c1 as usize, c0 as usize) };
    a * (103 - a) / 2 + (b - a - 1)
}

#[inline]
fn card_rank(c: u8) -> u8 {
    c / 4
}

#[inline]
fn card_suit(c: u8) -> u8 {
    c % 4
}

/// Generates a random 4-card turn board (card codes 0..51).
fn sample_turn_board(rng: &mut SplitMix64) -> [u8; 4] {
    let mut deck: [u8; 52] = std::array::from_fn(|i| i as u8);
    for i in 0..4 {
        let j = i + rng.next_usize(52 - i);
        deck.swap(i, j);
    }
    [deck[0], deck[1], deck[2], deck[3]]
}

/// A random turn on a given flop, to measure or teach one kind of board.
fn sample_turn_on_flop(rng: &mut SplitMix64, flop: [u8; 3]) -> [u8; 4] {
    loop {
        let turn = rng.next_usize(52) as u8;
        if !flop.contains(&turn) {
            return [flop[0], flop[1], flop[2], turn];
        }
    }
}

/// Situations written by `leaf_questions` (what real flop solves asked), one 2,664-byte record each.
static SPOTS_FILE: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
const QUESTION_BYTES: usize = 4 + 8 + 2 * 1326;

/// Board, pot, stack and both ranges (one byte per hand, cube root scale) of one written situation.
fn question(spot_idx: usize) -> Option<([u8; 4], f64, f64, &'static [u8], &'static [u8])> {
    let all = SPOTS_FILE.get()?;
    let q = &all[(spot_idx % (all.len() / QUESTION_BYTES)) * QUESTION_BYTES..][..QUESTION_BYTES];
    let number = |at: usize| f64::from(f32::from_le_bytes(q[at..at + 4].try_into().unwrap()));
    Some(([q[0], q[1], q[2], q[3]], number(4), number(8), &q[12..12 + 1326], &q[12 + 1326..]))
}

/// A flop with a pair (85%) or three of a kind (15%), any ranks. Random boards almost never show
/// these, and the first networks were weakest on them.
fn sample_paired_flop(rng: &mut SplitMix64) -> [u8; 3] {
    let rank = rng.next_usize(13);
    let skip = rng.next_usize(4);
    let suited = |suit: usize| (rank * 4 + suit) as u8;
    let mut same = (0..4).filter(|&s| s != skip).map(suited);
    let three = [same.next().unwrap(), same.next().unwrap(), same.next().unwrap()];
    if rng.next_usize(100) < 15 {
        return three;
    }
    let drop = rng.next_usize(3);
    let other = (rank + 1 + rng.next_usize(12)) % 13;
    [three[(drop + 1) % 3], three[(drop + 2) % 3], (other * 4 + rng.next_usize(4)) as u8]
}

/// Parses a flop such as `4s4d2c` into card codes (`rank * 4 + suit`, suits `cdhs`).
fn parse_flop(text: &str) -> [u8; 3] {
    let chars: Vec<char> = text.chars().collect();
    assert!(chars.len() == 6, "--flop needs three cards, for example 4s4d2c");
    let flop: [u8; 3] = std::array::from_fn(|i| {
        let rank = "23456789TJQKA".find(chars[i * 2]).expect("invalid rank in --flop");
        let suit = "cdhs".find(chars[i * 2 + 1]).expect("invalid suit in --flop");
        (rank * 4 + suit) as u8
    });
    assert!(flop[0] != flop[1] && flop[0] != flop[2] && flop[1] != flop[2], "--flop repeats a card");
    flop
}

/// Suit permutations (`perm[old_suit] = new_suit`) that map the turn board onto itself.
fn board_stabilizer(board: [u8; 4]) -> Vec<[u8; 4]> {
    let mut sorted_board = board;
    sorted_board.sort_unstable();
    let mut out = Vec::new();
    for a in 0..4u8 {
        for b in 0..4u8 {
            for c in 0..4u8 {
                for d in 0..4u8 {
                    let perm = [a, b, c, d];
                    let mut seen = [false; 4];
                    if perm.iter().any(|&x| std::mem::replace(&mut seen[x as usize], true)) {
                        continue;
                    }
                    let mut mapped = board.map(|card| card_rank(card) * 4 + perm[card_suit(card) as usize]);
                    mapped.sort_unstable();
                    if mapped == sorted_board {
                        out.push(perm);
                    }
                }
            }
        }
    }
    out
}

/// For each combo, the index of the smallest combo it maps to under the board's suit
/// symmetries. Combos with the same representative are strategically identical on this board.
fn suit_class_reps(board: [u8; 4], card0: &[u8], card1: &[u8]) -> Vec<usize> {
    let mut idx_of = vec![usize::MAX; NUM_COMBOS];
    for i in 0..card0.len() {
        idx_of[combo_idx_1326(card0[i], card1[i])] = i;
    }
    let perms = board_stabilizer(board);
    (0..card0.len())
        .map(|i| {
            perms
                .iter()
                .map(|perm| {
                    let p0 = card_rank(card0[i]) * 4 + perm[card_suit(card0[i]) as usize];
                    let p1 = card_rank(card1[i]) * 4 + perm[card_suit(card1[i]) as usize];
                    idx_of[combo_idx_1326(p0, p1)]
                })
                .min()
                .unwrap_or(i)
        })
        .collect()
}

/// DeepStack recursive probability split over suit classes: each class gets one share,
/// spread evenly over its members, so the range keeps the board's suit symmetry.
fn sample_recursive_range_symmetric(rng: &mut SplitMix64, reps: &[usize]) -> Vec<f64> {
    let n = reps.len();
    let classes: Vec<usize> = (0..n).filter(|&i| reps[i] == i).collect();
    let mut size = vec![0usize; n];
    for &r in reps {
        size[r] += 1;
    }
    let shares = sample_recursive_range(rng, classes.len());
    let mut share_of = vec![0.0f64; n];
    for (k, &c) in classes.iter().enumerate() {
        share_of[c] = shares[k];
    }
    (0..n).map(|i| share_of[reps[i]] / size[reps[i]] as f64).collect()
}

/// DeepStack recursive probability split over `n` unblocked combos.
fn sample_recursive_range(rng: &mut SplitMix64, n: usize) -> Vec<f64> {
    fn split(rng: &mut SplitMix64, out: &mut [f64], mass: f64) {
        let len = out.len();
        if len == 0 {
            return;
        }
        if len == 1 {
            out[0] = mass;
            return;
        }
        let u = rng.next_f64();
        let left_mass = mass * u;
        let mid = len / 2;
        split(rng, &mut out[..mid], left_mass);
        split(rng, &mut out[mid..], mass - left_mass);
    }
    let mut order: Vec<usize> = (0..n).collect();
    for i in 0..n {
        let j = i + rng.next_usize(n - i);
        order.swap(i, j);
    }
    let mut raw = vec![0.0f64; n];
    split(rng, &mut raw, 1.0);
    let mut out = vec![0.0f64; n];
    for i in 0..n {
        out[order[i]] = raw[i];
    }
    // Randomly zero out 25%-70% of combos so zero-reach combos are well represented
    let drop_frac = 0.25 + rng.next_f64() * 0.45;
    let mut sum = 0.0;
    for v in &mut out {
        if rng.next_f64() < drop_frac {
            *v = 0.0;
        }
        sum += *v;
    }
    if sum <= 1e-12 {
        out.fill(1.0 / (n as f64));
    } else {
        for v in &mut out {
            *v /= sum;
        }
    }
    out
}

/// Generates a realistic flop-filtered turn range using preflop hand-class equity + turn board interaction.
/// `forced_mode`: `Some(0)` = capped caller, `Some(1)` = polarized bettor, `Some(2)` = condensed/over-folded.
fn sample_realistic_range(
    rng: &mut SplitMix64,
    board: [u8; 4],
    card0: &[u8],
    card1: &[u8],
    distort_nodelock: bool,
    forced_mode: Option<usize>,
    reps: Option<&[usize]>,
) -> Vec<f64> {
    let n = card0.len();
    let vpip = 0.14 + rng.next_f64() * 0.42; // 14%..56% preflop width
    let board_ranks = [
        card_rank(board[0]),
        card_rank(board[1]),
        card_rank(board[2]),
        card_rank(board[3]),
    ];
    let mut suit_counts = [0u8; 4];
    for &b in &board {
        suit_counts[card_suit(b) as usize] += 1;
    }

    let mut scores = vec![0.0f64; n];
    for i in 0..n {
        let r0 = card_rank(card0[i]) as f64;
        let r1 = card_rank(card1[i]) as f64;
        let hi = r0.max(r1);
        let lo = r0.min(r1);
        let suited = card_suit(card0[i]) == card_suit(card1[i]);
        let pair = r0 == r1;
        // Preflop playability score
        let mut s = hi * 1.4 + lo * 0.9 + if pair { 9.0 } else { 0.0 } + if suited { 2.5 } else { 0.0 }
            - (hi - lo).min(5.0) * 0.6;
        // Flop/turn board interaction boost (pairs, flush draws, overcards)
        let hits = board_ranks.iter().filter(|&&br| br == card_rank(card0[i]) || br == card_rank(card1[i])).count();
        s += (hits as f64) * 5.5;
        if suited && suit_counts[card_suit(card0[i]) as usize] >= 2 {
            s += 4.0;
        }
        scores[i] = s;
    }

    // Determine cutoff percentile for preflop+flop survival
    let mut sorted = scores.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let cutoff_idx = ((1.0 - vpip) * (n as f64)).clamp(0.0, (n - 1) as f64) as usize;
    let cutoff = sorted[cutoff_idx];

    let mode = match forced_mode {
        Some(m) => m,
        None => if distort_nodelock { rng.next_usize(3) } else { 99 },
    };
    // With `reps`, the near-cutoff coin is drawn once per suit class (keeps the range suit-symmetric).
    let class_coin: Option<Vec<f64>> = reps.map(|reps| {
        let mut u = vec![0.0f64; n];
        for i in 0..n {
            if reps[i] == i {
                u[i] = rng.next_f64();
            }
        }
        (0..n).map(|i| u[reps[i]]).collect()
    });
    let mut weights = vec![0.0f64; n];
    let mut sum = 0.0;
    for i in 0..n {
        let delta = scores[i] - cutoff;
        let near_cutoff_kept = delta < 0.0 && delta > -3.0 && match &class_coin {
            Some(u) => u[i] < 0.2,
            None => rng.next_f64() < 0.2,
        };
        let mut w = if delta >= 0.0 {
            1.0 / (1.0 + (-delta * 0.45).exp())
        } else if near_cutoff_kept {
            0.25
        } else {
            0.0
        };
        // Node-lock distortions: 0 = capped top, 1 = polarized (drop middle), 2 = over-folded weak
        if mode == 0 && delta > 7.5 {
            w *= 0.15;
        } else if mode == 1 && delta > 1.5 && delta < 6.0 {
            w *= 0.2;
        } else if mode == 2 && delta < 2.0 {
            w *= 0.1;
        }
        weights[i] = w;
        sum += w;
    }
    if sum <= 1e-12 {
        weights.fill(1.0 / (n as f64));
    } else {
        for v in &mut weights {
            *v /= sum;
        }
    }
    weights
}

struct SpotRecord {
    bytes: Vec<u8>,
    expl_pct_pot: f64,
    iters_used: u32,
    /// False when any number in the record is NaN or infinite. Such records are never written:
    /// one would turn a training run's loss into NaN.
    finite: bool,
}

/// Spots whose solve produced a NaN or infinite number, so their record was not written.
static SKIPPED_NONFINITE: AtomicUsize = AtomicUsize::new(0);

/// Per-run generation settings. Defaults reproduce the original `golden_v1` datasets exactly.
#[derive(Clone, Copy)]
struct GenCfg {
    /// 0 writes boards, ranges, pots and rake with zero values and no solve: seed spots for
    /// `tools/train_turn_split.py`, whose labels come from a teacher network.
    iters: u32,
    /// Stop early once root exploitability (% pot) is at or below this; 0 disables adaptive stopping.
    target_expl: f64,
    spr_min: f64,
    spr_max: f64,
    pot_min: f64,
    pot_max: f64,
    /// 0 = rake-free (original datasets); 1 = cash-game rake menu (see `sample_rake`).
    rake_mode: u8,
    /// 2 = original sampling. 3 = suit-symmetric ranges, effective stack and pot sampled
    /// together from realistic stack depths, and earlier adaptive stopping for low SPR.
    sampler: u32,
    /// Print one line per solved spot (index, iterations, exploitability, seconds).
    trace: bool,
    /// Every board starts with this flop; None samples all four cards.
    flop: Option<[u8; 3]>,
    /// Every flop has a pair or three of a kind (`sample_paired_flop`).
    paired_flops: bool,
    /// Solve only combos either player holds, then label the rest by best response (E1).
    active_union: bool,
}

/// Effective stack at the start of the hand (bb): 60% 40-150, 25% 10-40, 15% 150-300,
/// log-uniform inside each band. The turn pot is log-uniform up to 1.6x that stack, and the
/// stack behind is what is left after each player put in half the pot.
fn sample_stack_and_pot(rng: &mut SplitMix64, cfg: &GenCfg) -> Option<(f64, f64)> {
    for _ in 0..64 {
        let u = rng.next_f64();
        let (lo, hi) = if u < 0.60 { (40.0, 150.0) } else if u < 0.85 { (10.0, 40.0) } else { (150.0, 300.0) };
        let start: f64 = lo * (hi / lo as f64).powf(rng.next_f64());
        let pot_hi = cfg.pot_max.min(1.6 * start);
        if pot_hi < cfg.pot_min {
            continue;
        }
        let pot = (cfg.pot_min * (pot_hi / cfg.pot_min).powf(rng.next_f64())).round().max(cfg.pot_min);
        let behind = start - pot * 0.5;
        let spr = behind / pot;
        if behind <= 0.0 || spr < cfg.spr_min || spr > cfg.spr_max {
            continue;
        }
        return Some((pot, (behind * 2.0).round() * 0.5));
    }
    None
}

/// Samples a rake configuration from its own RNG stream, so every other sampled quantity
/// (board, ranges, pot, SPR) is identical whatever the rake mode.
/// Cash menu: 25% rake-free; otherwise 2.5-6% of the pot, capped at 0.5-5 bb (15% uncapped).
fn sample_rake(spot_idx: usize, base_seed: u64, mode: u8) -> (f64, f64) {
    if mode == 0 {
        return (0.0, 0.0);
    }
    let mut r = SplitMix64::new(base_seed ^ 0xA5A5_5A5A_C3C3_3C3C ^ ((spot_idx as u64).wrapping_mul(0xbf58476d1ce4e5b9)));
    if r.next_f64() < 0.25 {
        return (0.0, 0.0);
    }
    // 2.5% to 6.0% in 0.1% steps.
    let pct = ((0.025 + r.next_f64() * 0.035) * 1000.0).round() / 1000.0;
    let cap = if r.next_f64() < 0.15 { 0.0 } else { ((0.5 + r.next_f64() * 4.5) * 4.0).round() / 4.0 };
    (pct, cap)
}

/// Iterations between exploitability checks when adaptive stopping is on.
const ADAPT_CHUNK: u32 = 50;
/// Never stop before this many iterations (DCFR averages are unreliable earlier).
const ADAPT_MIN_ITERS: u32 = 100;

fn solve_single_turn_spot(
    spot_idx: usize,
    base_seed: u64,
    cfg: GenCfg,
    abstraction_id: u32,
) -> SpotRecord {
    let mut rng = SplitMix64::new(base_seed ^ ((spot_idx as u64).wrapping_mul(0x9e3779b97f4a7c15)));
    let asked = question(spot_idx);
    let board = match cfg.flop {
        _ if asked.is_some() => asked.unwrap().0,
        Some(flop) => sample_turn_on_flop(&mut rng, flop),
        None if cfg.paired_flops => {
            let flop = sample_paired_flop(&mut rng);
            sample_turn_on_flop(&mut rng, flop)
        }
        None => sample_turn_board(&mut rng),
    };
    let mut blocked = [false; 52];
    for &b in &board {
        blocked[b as usize] = true;
    }

    // Build ALL 1,128 board-disjoint combos (never drop zero-reach combos!)
    let mut turn_card0 = Vec::with_capacity(1128);
    let mut turn_card1 = Vec::with_capacity(1128);
    let mut turn_idx1326 = Vec::with_capacity(1128);
    for c0 in 0..52u8 {
        if blocked[c0 as usize] { continue; }
        for c1 in (c0 + 1)..52u8 {
            if blocked[c1 as usize] { continue; }
            turn_card0.push(c0);
            turn_card1.push(c1);
            turn_idx1326.push(combo_idx_1326(c0, c1));
        }
    }
    let r_turn = turn_card0.len();
    let reps_vec = if cfg.sampler >= 3 { Some(suit_class_reps(board, &turn_card0, &turn_card1)) } else { None };
    let reps = reps_vec.as_deref();

    // 50% realistic flop-filtered (with positional capped-vs-uncapped asymmetry on 60% of them),
    // 30% DeepStack recursive, 20% node-lock distorted.
    let bucket = spot_idx % 10;
    let range_kind: u8 = if bucket < 5 { 0 } else if bucket < 8 { 1 } else { 2 };
    let (oop_prior, ip_prior) = match range_kind {
        _ if asked.is_some() => {
            let (_, _, _, oop, ip) = asked.unwrap();
            let weights = |range: &[u8]| -> Vec<f64> {
                let w: Vec<f64> = turn_idx1326.iter().map(|&h| (f64::from(range[h as usize]) / 255.0).powi(3)).collect();
                let sum: f64 = w.iter().sum();
                w.iter().map(|v| v / sum).collect()
            };
            (weights(oop), weights(ip))
        }
        0 => match bucket {
            // OOP check-called flop (capped) vs IP c-bettor (polarized/uncapped)
            0 | 1 => (
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, Some(0), reps),
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, Some(1), reps),
            ),
            // IP called flop probe/check-raise (capped) vs OOP uncapped
            2 => (
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, None, reps),
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, Some(0), reps),
            ),
            // Balanced realistic ranges
            _ => (
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, None, reps),
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, None, reps),
            ),
        },
        1 => match reps {
            Some(reps) => (
                sample_recursive_range_symmetric(&mut rng, reps),
                sample_recursive_range_symmetric(&mut rng, reps),
            ),
            None => (
                sample_recursive_range(&mut rng, r_turn),
                sample_recursive_range(&mut rng, r_turn),
            ),
        },
        _ => (
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, true, None, reps),
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, true, None, reps),
        ),
    };

    // Sample pot & log-uniform SPR across [0.35, 10.0] (covers 4BP/3BP/MTT short turns + deep SRP turns)
    // Rake comes from a separate RNG stream (rake mode 0 reproduces the original rake-free data).
    let joint = if cfg.sampler >= 3 { sample_stack_and_pot(&mut rng, &cfg) } else { None };
    let (pot_bb, eff_stack_bb) = match joint {
        _ if asked.is_some() => (asked.unwrap().1, asked.unwrap().2),
        Some(v) => v,
        None => {
            let pot_bb = (cfg.pot_min + rng.next_f64() * (cfg.pot_max - cfg.pot_min)).round();
            let spr = cfg.spr_min * (cfg.spr_max / cfg.spr_min).powf(rng.next_f64());
            (pot_bb, ((pot_bb * spr) * 2.0).round() * 0.5)
        }
    };
    let (rake_pct, rake_cap_bb) = sample_rake(spot_idx, base_seed, cfg.rake_mode);

    // Canonical bet abstraction matching Step 3 Golden Exact Flops
    let (bet_pcts, raise_pcts, raise_cap): (&[f64], &[f64], usize) = if abstraction_id == 3 {
        // golden_v2: 33% / 75% / 125% overbet + All-in, raise_cap = 1
        (&[0.33, 0.75, 1.25], &[1.0], 1)
    } else if abstraction_id == 2 {
        (&[0.33, 0.75], &[1.0], 1)
    } else {
        // golden_v1: 66% + All-in, raise_cap = 1
        (&[0.66], &[1.0], 1)
    };

    let turn_nodes = build_street_tree(pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, true);

    // Build exact suit-isomorphic canonical river branches (collapses G-orbits with zero approximation)
    let branches = if cfg.iters == 0 {
        Vec::new()
    } else {
        build_canonical_river_branches(board, &turn_card0, &turn_card1, &oop_prior, &ip_prior)
    };

    // Build river subtree templates for every non-all-in turn showdown leaf
    let mut tmpl: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = vec![None; turn_nodes.len()];
    for (id, node) in turn_nodes.iter().enumerate() {
        if node.is_terminal && node.terminal_reason == 1 {
            let commit = node.invest0;
            let rem_stack = (eff_stack_bb - commit).max(0.0);
            if rem_stack > 0.05 {
                let pot_r = pot_bb + commit * 2.0;
                let r_nodes = build_street_tree(pot_r, rem_stack, bet_pcts, raise_pcts, raise_cap, true);
                tmpl[id] = Some((pot_r, commit, r_nodes));
            }
        }
    }

    let t_spot = Instant::now();
    // Sampler v3: low-SPR spots converge in a few dozen iterations, so they may stop at the first check.
    let min_iters = if cfg.sampler >= 3 && eff_stack_bb / pot_bb.max(1e-9) < 1.5 {
        ADAPT_CHUNK
    } else {
        ADAPT_MIN_ITERS
    };
    let new_core = |c0: Vec<u8>, c1: Vec<u8>, op: Vec<f64>, ip: Vec<f64>, br: Vec<RiverBranchSpec>| {
        TurnSolverCore::new(pot_bb, rake_pct, rake_cap_bb, 1.5, 0.0, 2.0, c0, c1, op, ip, turn_nodes.clone(), br, tmpl.clone())
    };
    // Adaptive stopping: (iterations used, OOP combo EVs, IP combo EVs, exploitability in bb).
    let solve = |core: &mut TurnSolverCore| -> (u32, Vec<f64>, Vec<f64>, f64) {
        let mut iters_used = 0u32;
        if cfg.target_expl > 0.0 {
            loop {
                let step = ADAPT_CHUNK.min(cfg.iters - iters_used);
                core.step_iterations(step);
                iters_used += step;
                let (o, i, e) = core.compute_root_evs_and_exploitability();
                let pct = if pot_bb > 0.0 { (e / pot_bb) * 100.0 } else { 0.0 };
                if iters_used >= cfg.iters || (iters_used >= min_iters && pct <= cfg.target_expl) {
                    break (iters_used, o, i, e);
                }
            }
        } else {
            core.step_iterations(cfg.iters);
            let (o, i, e) = core.compute_root_evs_and_exploitability();
            (cfg.iters, o, i, e)
        }
    };
    let (iters_used, oop_ev_bb, ip_ev_bb, expl_bb) = if cfg.iters == 0 {
        (0, vec![0.0; r_turn], vec![0.0; r_turn], 0.0)
    } else if cfg.active_union {
        // Solve only the combos either player holds; value the rest by best response.
        let held: Vec<usize> = (0..r_turn).filter(|&i| oop_prior[i] > 0.0 || ip_prior[i] > 0.0).collect();
        let pick_u8 = |v: &[u8]| held.iter().map(|&i| v[i]).collect::<Vec<u8>>();
        let pick_f = |v: &[f64]| held.iter().map(|&i| v[i]).collect::<Vec<f64>>();
        let (h0, h1, hop, hip) = (pick_u8(&turn_card0), pick_u8(&turn_card1), pick_f(&oop_prior), pick_f(&ip_prior));
        let h_branches = build_canonical_river_branches(board, &h0, &h1, &hop, &hip);
        let mut small = new_core(h0, h1, hop, hip, h_branches);
        let (it, _, _, e) = solve(&mut small);
        let mut full = new_core(turn_card0.clone(), turn_card1.clone(), oop_prior.clone(), ip_prior.clone(), branches);
        full.import_average_strategy(&small);
        drop(small);
        let rep = full.compute_root_report();
        let mut o = rep.oop_combo_evs;
        let mut ip = rep.ip_combo_evs;
        let mut is_held = vec![false; r_turn];
        for &i in &held {
            is_held[i] = true;
        }
        for i in 0..r_turn {
            if !is_held[i] {
                o[i] = rep.oop_combo_br[i];
                ip[i] = rep.ip_combo_br[i];
            }
        }
        if cfg.trace {
            println!(
                "TRACE_AU spot={spot_idx} held={}/{r_turn} expl_small={:.4} expl_full={:.4}",
                held.len(),
                e / pot_bb * 100.0,
                rep.exploitability_bb / pot_bb * 100.0
            );
        }
        (it, o, ip, e)
    } else {
        let mut core = new_core(turn_card0.clone(), turn_card1.clone(), oop_prior.clone(), ip_prior.clone(), branches);
        solve(&mut core)
    };
    let expl_pct_pot = if pot_bb > 0.0 { (expl_bb / pot_bb) * 100.0 } else { 0.0 };
    if cfg.trace {
        println!(
            "TRACE spot={spot_idx} iters={iters_used} expl={expl_pct_pot:.4} secs={:.3} spr={:.2}",
            t_spot.elapsed().as_secs_f64(),
            eff_stack_bb / pot_bb.max(1e-9)
        );
    }

    // Pack into 1,326-combo canonical arrays (pot-normalized CFVs)
    let mut oop_reach_1326 = [0.0f32; NUM_COMBOS];
    let mut ip_reach_1326 = [0.0f32; NUM_COMBOS];
    let mut oop_cfv_1326 = [0.0f32; NUM_COMBOS];
    let mut ip_cfv_1326 = [0.0f32; NUM_COMBOS];
    let inv_pot = if pot_bb > 0.0 { 1.0 / pot_bb } else { 0.0 };
    for i in 0..r_turn {
        let idx = turn_idx1326[i];
        oop_reach_1326[idx] = oop_prior[i] as f32;
        ip_reach_1326[idx] = ip_prior[i] as f32;
        oop_cfv_1326[idx] = (oop_ev_bb[i] * inv_pot) as f32;
        ip_cfv_1326[idx] = (ip_ev_bb[i] * inv_pot) as f32;
    }

    let mut bytes = Vec::with_capacity(RECORD_BYTES as usize);
    bytes.extend_from_slice(&board);
    bytes.extend_from_slice(&[range_kind, 0, 0, 0]);
    bytes.extend_from_slice(&(pot_bb as f32).to_le_bytes());
    bytes.extend_from_slice(&(eff_stack_bb as f32).to_le_bytes());
    bytes.extend_from_slice(&(rake_pct as f32).to_le_bytes());
    bytes.extend_from_slice(&(rake_cap_bb as f32).to_le_bytes());
    bytes.extend_from_slice(&(expl_pct_pot as f32).to_le_bytes());
    for &v in &oop_reach_1326 { bytes.extend_from_slice(&v.to_le_bytes()); }
    for &v in &ip_reach_1326 { bytes.extend_from_slice(&v.to_le_bytes()); }
    for &v in &oop_cfv_1326 { bytes.extend_from_slice(&v.to_le_bytes()); }
    for &v in &ip_cfv_1326 { bytes.extend_from_slice(&v.to_le_bytes()); }
    debug_assert_eq!(bytes.len(), RECORD_BYTES as usize);

    let finite = expl_pct_pot.is_finite()
        && [pot_bb, eff_stack_bb, rake_pct, rake_cap_bb].iter().all(|v| v.is_finite())
        && [&oop_reach_1326, &ip_reach_1326, &oop_cfv_1326, &ip_cfv_1326]
            .iter()
            .all(|a| a.iter().all(|v| v.is_finite()));
    if !finite {
        SKIPPED_NONFINITE.fetch_add(1, Ordering::Relaxed);
        println!("[nonfinite] spot {spot_idx}: NaN or infinite result, record not written");
    }
    SpotRecord { bytes, expl_pct_pot, iters_used, finite }
}

fn header_bytes(abstraction_id: u32, spots: u32, iters: u32, sampler: u32) -> [u8; 32] {
    let mut h = [0u8; 32];
    h[0..4].copy_from_slice(b"RTSD");
    h[4..8].copy_from_slice(&1u32.to_le_bytes());
    h[8..12].copy_from_slice(&abstraction_id.to_le_bytes());
    h[12..16].copy_from_slice(&spots.to_le_bytes());
    h[16..20].copy_from_slice(&iters.to_le_bytes());
    h[20..24].copy_from_slice(&RECORD_BYTES.to_le_bytes());
    h[24..28].copy_from_slice(&solver_version().to_le_bytes());
    // Bytes [28..32]: sampler version. Older shards have 0 there, which means sampler 2.
    h[28..32].copy_from_slice(&sampler.to_le_bytes());
    h
}

fn header_sampler(h: &[u8; 32]) -> u32 {
    match u32::from_le_bytes([h[28], h[29], h[30], h[31]]) {
        0 => 2,
        v => v,
    }
}

/// A final shard is only ever created by renaming a fully written temp file, so it is complete
/// when its header matches this run and its size matches its header count. The count may be
/// below `spots` when non-finite records were left out.
fn shard_is_complete(path: &Path, abstraction_id: u32, spots: usize, sampler: u32) -> bool {
    let Ok(meta) = fs::metadata(path) else { return false };
    let Ok(mut f) = File::open(path) else { return false };
    let mut h = [0u8; 32];
    use std::io::Read;
    if f.read_exact(&mut h).is_err() {
        return false;
    }
    let count = u32::from_le_bytes([h[12], h[13], h[14], h[15]]) as usize;
    &h[0..4] == b"RTSD"
        && u32::from_le_bytes([h[8], h[9], h[10], h[11]]) == abstraction_id
        && count <= spots
        && meta.len() == 32 + (count as u64) * (RECORD_BYTES as u64)
        && u32::from_le_bytes([h[24], h[25], h[26], h[27]]) == solver_version()
        && header_sampler(&h) == sampler
}

/// A shard interrupted by `--stop-file` is saved as `<shard>.partial` (its finished records)
/// plus `<shard>.partial.idx` (their positions in the shard, u32 each). Returns them if both
/// files are valid for this run.
fn load_partial_shard(final_path: &str, abstraction_id: u32, sampler: u32, count: usize) -> Vec<(usize, Vec<u8>)> {
    let Ok(data) = fs::read(format!("{final_path}.partial")) else { return Vec::new() };
    let Ok(idx) = fs::read(format!("{final_path}.partial.idx")) else { return Vec::new() };
    if data.len() < 32 || idx.len() % 4 != 0 {
        return Vec::new();
    }
    let mut h = [0u8; 32];
    h.copy_from_slice(&data[..32]);
    let n = u32::from_le_bytes([h[12], h[13], h[14], h[15]]) as usize;
    let ok = &h[0..4] == b"RTSD"
        && u32::from_le_bytes([h[8], h[9], h[10], h[11]]) == abstraction_id
        && u32::from_le_bytes([h[24], h[25], h[26], h[27]]) == solver_version()
        && header_sampler(&h) == sampler
        && n == idx.len() / 4
        && data.len() == 32 + n * RECORD_BYTES as usize;
    if !ok {
        return Vec::new();
    }
    let rb = RECORD_BYTES as usize;
    (0..n)
        .filter_map(|k| {
            let local = u32::from_le_bytes([idx[4 * k], idx[4 * k + 1], idx[4 * k + 2], idx[4 * k + 3]]) as usize;
            (local < count).then(|| (local, data[32 + k * rb..32 + (k + 1) * rb].to_vec()))
        })
        .collect()
}

fn record_expl(bytes: &[u8]) -> f64 {
    f32::from_le_bytes([bytes[24], bytes[25], bytes[26], bytes[27]]) as f64
}

fn current_git_commit() -> String {
    std::process::Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut out_path = String::from("data/turn_shard0.rtsd");
    let mut spots: usize = 100;
    let mut iters: u32 = 200;
    let mut threads: usize = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    let mut seed_offset: usize = 0;
    let mut abstraction_name = String::from("golden_v1");
    let mut shard_size: usize = 0;
    let mut target_expl: f64 = 0.0;
    let mut spr_min = 0.35f64;
    let mut spr_max = 10.0f64;
    let mut pot_min = 4.0f64;
    let mut pot_max = 40.0f64;
    let mut rake_mode: u8 = 0;
    let mut allow_val_seeds = false;
    let mut sampler: u32 = 2;
    let mut stop_file: Option<String> = None;
    let mut trace = false;
    let mut flop: Option<[u8; 3]> = None;
    let mut paired_flops = false;
    let mut active_union = false;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--out" => { i += 1; out_path = args[i].clone(); }
            "--spots" => { i += 1; spots = args[i].parse().expect("invalid --spots"); }
            "--iters" => { i += 1; iters = args[i].parse().expect("invalid --iters"); }
            "--threads" => { i += 1; threads = args[i].parse().expect("invalid --threads"); }
            "--seed-offset" => { i += 1; seed_offset = args[i].parse().expect("invalid --seed-offset"); }
            "--abstraction" => { i += 1; abstraction_name = args[i].clone(); }
            "--shard-size" => { i += 1; shard_size = args[i].parse().expect("invalid --shard-size"); }
            "--target-expl" => { i += 1; target_expl = args[i].parse().expect("invalid --target-expl"); }
            "--spr-min" => { i += 1; spr_min = args[i].parse().expect("invalid --spr-min"); }
            "--spr-max" => { i += 1; spr_max = args[i].parse().expect("invalid --spr-max"); }
            "--pot-min" => { i += 1; pot_min = args[i].parse().expect("invalid --pot-min"); }
            "--pot-max" => { i += 1; pot_max = args[i].parse().expect("invalid --pot-max"); }
            "--allow-val-seeds" => { allow_val_seeds = true; }
            "--sampler" => {
                i += 1;
                sampler = match args[i].as_str() {
                    "v2" => 2,
                    "v3" => 3,
                    other => { eprintln!("Unknown --sampler '{other}' (expected v2 or v3)"); std::process::exit(1); }
                };
            }
            "--stop-file" => { i += 1; stop_file = Some(args[i].clone()); }
            "--trace" => { trace = true; }
            "--flop" => { i += 1; flop = Some(parse_flop(&args[i])); }
            "--spots-file" => {
                i += 1;
                let bytes = std::fs::read(&args[i]).expect("read --spots-file");
                assert!(!bytes.is_empty() && bytes.len() % QUESTION_BYTES == 0, "--spots-file has a broken length");
                SPOTS_FILE.set(bytes).expect("--spots-file given twice");
            }
            "--paired-flops" => { paired_flops = true; }
            "--active-union" => { active_union = true; }
            "--rake" => {
                i += 1;
                rake_mode = match args[i].as_str() {
                    "none" => 0,
                    "cash" => 1,
                    other => { eprintln!("Unknown --rake '{other}' (expected none or cash)"); std::process::exit(1); }
                };
            }
            other => {
                eprintln!("Unknown flag: {other}");
                std::process::exit(1);
            }
        }
        i += 1;
    }

    const VAL_SEED_START: usize = 9_000_000;
    if !allow_val_seeds && seed_offset.saturating_add(spots) >= VAL_SEED_START {
        eprintln!(
            "Refusing seed range {}..{} because it reaches or overlaps held-out validation seeds (>= {VAL_SEED_START}). Pass --allow-val-seeds to override intentionally.",
            seed_offset,
            seed_offset.saturating_add(spots),
        );
        std::process::exit(1);
    }

    let abstraction_id: u32 = match abstraction_name.as_str() {
        "golden_v1" => 1,
        "rich_v1" => 2,
        "golden_v2" => 3,
        other => {
            eprintln!("Unknown --abstraction '{other}' (expected golden_v1, rich_v1 or golden_v2)");
            std::process::exit(1);
        }
    };
    if !(spr_min > 0.0 && spr_max > spr_min && pot_min > 0.0 && pot_max >= pot_min) {
        eprintln!("Invalid ranges: need 0 < spr-min < spr-max and 0 < pot-min <= pot-max");
        std::process::exit(1);
    }
    if active_union {
        SOLVER_VERSION.store(3, Ordering::Relaxed);
    }
    let sv = solver_version();
    let cfg = GenCfg { iters, target_expl, spr_min, spr_max, pot_min, pot_max, rake_mode, sampler, trace, flop, paired_flops, active_union };
    let stop_requested = || stop_file.as_deref().is_some_and(|p| Path::new(p).exists());

    if let Some(parent) = Path::new(&out_path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).expect("failed to create output dir");
        }
    }

    println!(
        "riverline-datagen: out={} spots={} iters={} threads={} seed_offset={} abstraction={} ({}) shard_size={} target_expl={} spr=[{},{}] pot=[{},{}] rake={}",
        out_path, spots, iters, threads, seed_offset, abstraction_name, abstraction_id,
        shard_size, target_expl, spr_min, spr_max, pot_min, pot_max,
        if rake_mode == 1 { "cash" } else { "none" }
    );

    let base_seed: u64 = 0x5249_5645_524c_494eu64; // "RIVERLIN"
    let t0 = Instant::now();
    // (records written, sum expl, sum iters used)
    let mut total_done = 0usize;
    let sum_expl: f64;
    let sum_iters: f64;
    // Records solved in this run (excludes shards skipped on resume), used as the stats divisor.
    let measured: usize;

    if shard_size == 0 {
        // Single file. The header count is patched every CHECKPOINT records, so a crashed run
        // leaves a file that still loads (up to the last checkpoint) instead of a corrupt one.
        const CHECKPOINT: usize = 250;
        let file = File::create(&out_path).expect("failed to create shard file");
        let mut writer = BufWriter::with_capacity(4 * 1024 * 1024, file);
        writer.write_all(&header_bytes(abstraction_id, 0, iters, sampler)).unwrap();
        writer.flush().unwrap();
        let writer_mx = Mutex::new((writer, 0usize, 0.0f64, 0.0f64));
        let next_idx = AtomicUsize::new(0);
        std::thread::scope(|s| {
            for _ in 0..threads.max(1) {
                s.spawn(|| loop {
                    if stop_requested() {
                        break;
                    }
                    let local_i = next_idx.fetch_add(1, Ordering::Relaxed);
                    if local_i >= spots {
                        break;
                    }
                    let rec = solve_single_turn_spot(seed_offset + local_i, base_seed, cfg, abstraction_id);
                    if !rec.finite {
                        continue;
                    }
                    let mut g = writer_mx.lock().unwrap();
                    g.0.write_all(&rec.bytes).expect("write failed");
                    g.1 += 1;
                    g.2 += rec.expl_pct_pot;
                    g.3 += rec.iters_used as f64;
                    let done = g.1;
                    if done % CHECKPOINT == 0 {
                        use std::io::Seek;
                        g.0.flush().unwrap();
                        let f = g.0.get_mut();
                        f.seek(std::io::SeekFrom::Start(12)).unwrap();
                        f.write_all(&(done as u32).to_le_bytes()).unwrap();
                        f.seek(std::io::SeekFrom::End(0)).unwrap();
                        f.flush().unwrap();
                    }
                    if done % 25 == 0 || done == spots {
                        let el = t0.elapsed().as_secs_f64().max(1e-6);
                        let rate = (done as f64) / el;
                        let eta_min = ((spots - done) as f64) / rate / 60.0;
                        println!(
                            "[{done}/{spots}] {rate:.2} spots/s | mean_expl={:.3}% pot | mean_iters={:.0} | elapsed={el:.1}s | ETA={eta_min:.1}m",
                            g.2 / (done as f64),
                            g.3 / (done as f64)
                        );
                    }
                });
            }
        });
        let mut g = writer_mx.into_inner().unwrap();
        {
            use std::io::Seek;
            g.0.flush().unwrap();
            let f = g.0.get_mut();
            f.seek(std::io::SeekFrom::Start(12)).unwrap();
            f.write_all(&(g.1 as u32).to_le_bytes()).unwrap();
            f.flush().unwrap();
        }
        total_done = g.1;
        sum_expl = g.2;
        sum_iters = g.3;
        measured = g.1;
    } else {
        // Streaming multi-shard mode (#8): deterministic, ordered, resumable, with ZERO
        // per-shard thread barrier. Threads pull continuously across all pending shards; the
        // thread that finishes the last spot of shard `k` flushes & atomically renames shard `k`
        // while all other threads are already solving shard `k+1`.
        struct PendingShard {
            k: usize,
            lo: usize,
            count: usize,
            final_path: String,
            remaining: AtomicUsize,
            results: Mutex<Vec<Option<SpotRecord>>>,
        }
        let stem = out_path.strip_suffix(".rtsd").unwrap_or(&out_path).to_string();
        let n_shards = (spots + shard_size - 1) / shard_size;
        let mut pending: Vec<PendingShard> = Vec::new();
        let mut task_map: Vec<(usize, usize)> = Vec::new(); // (pending_idx, local_i)
        for k in 0..n_shards {
            let lo = k * shard_size;
            let hi = ((k + 1) * shard_size).min(spots);
            let count = hi - lo;
            let final_path = format!("{stem}.part{k:05}.rtsd");
            // Never overwrite shards made with another sampler (for example a relaunched v2 run
            // whose worker now defaults to v3): stop and let the operator pass --sampler.
            if let Ok(bytes) = fs::read(&final_path) {
                if bytes.len() >= 32 {
                    let mut h = [0u8; 32];
                    h.copy_from_slice(&bytes[..32]);
                    if &h[0..4] == b"RTSD" && header_sampler(&h) != sampler {
                        eprintln!(
                            "{final_path} was made with sampler v{}, this run uses v{sampler}. Refusing to mix; pass --sampler v{} to resume it.",
                            header_sampler(&h),
                            header_sampler(&h)
                        );
                        std::process::exit(2);
                    }
                }
            }
            if shard_is_complete(Path::new(&final_path), abstraction_id, count, sampler) {
                total_done += count;
                println!("shard {k}/{n_shards}: complete (solver_v{}), skipping", solver_version());
                continue;
            }
            let p_idx = pending.len();
            let mut results: Vec<Option<SpotRecord>> = (0..count).map(|_| None).collect();
            for (local, bytes) in load_partial_shard(&final_path, abstraction_id, sampler, count) {
                let expl_pct_pot = record_expl(&bytes);
                results[local] = Some(SpotRecord { bytes, expl_pct_pot, iters_used: 0, finite: true });
            }
            let resumed = results.iter().filter(|r| r.is_some()).count();
            if resumed > 0 {
                println!("shard {k}/{n_shards}: resuming with {resumed} records from the partial file");
            }
            for local_i in 0..count {
                if results[local_i].is_none() {
                    task_map.push((p_idx, local_i));
                }
            }
            pending.push(PendingShard {
                k,
                lo,
                count,
                final_path,
                remaining: AtomicUsize::new(count - resumed),
                results: Mutex::new(results),
            });
        }
        let next_task = AtomicUsize::new(0);
        let completed_spots = AtomicUsize::new(0);
        let stats_mx = Mutex::new((0usize, 0.0f64, 0.0f64)); // (measured, sum_expl, sum_iters)
        std::thread::scope(|s| {
            for _ in 0..threads.max(1) {
                s.spawn(|| loop {
                    if stop_requested() {
                        break;
                    }
                    let t_idx = next_task.fetch_add(1, Ordering::Relaxed);
                    if t_idx >= task_map.len() {
                        break;
                    }
                    let (p_idx, local_i) = task_map[t_idx];
                    let sh = &pending[p_idx];
                    let rec = solve_single_turn_spot(
                        seed_offset + sh.lo + local_i,
                        base_seed,
                        cfg,
                        abstraction_id,
                    );
                    sh.results.lock().unwrap()[local_i] = Some(rec);
                    let done_now = completed_spots.fetch_add(1, Ordering::Relaxed) + 1;
                    if done_now % 250 == 0 {
                        let el = t0.elapsed().as_secs_f64().max(1e-6);
                        let rate = done_now as f64 / el;
                        let eta_m = (task_map.len().saturating_sub(done_now) as f64 / rate.max(1e-6)) / 60.0;
                        println!(
                            "[streaming {done_now}/{}] {rate:.2} spots/s | elapsed={el:.1}s | ETA={eta_m:.1}m",
                            task_map.len()
                        );
                    }
                    if sh.remaining.fetch_sub(1, Ordering::AcqRel) == 1 {
                        let tmp_path = format!("{}.tmp", sh.final_path);
                        let mut w = BufWriter::with_capacity(
                            4 * 1024 * 1024,
                            File::create(&tmp_path).expect("create tmp shard"),
                        );
                        let recs: Vec<SpotRecord> = std::mem::take(&mut *sh.results.lock().unwrap())
                            .into_iter()
                            .map(|r| r.expect("missing spot result"))
                            .filter(|r| r.finite)
                            .collect();
                        let written = recs.len();
                        w.write_all(&header_bytes(abstraction_id, written as u32, iters, sampler)).unwrap();
                        let mut sh_expl = 0.0f64;
                        let mut sh_iters = 0.0f64;
                        for r in recs.into_iter() {
                            w.write_all(&r.bytes).unwrap();
                            sh_expl += r.expl_pct_pot;
                            sh_iters += r.iters_used as f64;
                        }
                        w.flush().unwrap();
                        drop(w);
                        fs::rename(&tmp_path, &sh.final_path).expect("rename shard");
                        let _ = fs::remove_file(format!("{}.partial", sh.final_path));
                        let _ = fs::remove_file(format!("{}.partial.idx", sh.final_path));
                        let mut st = stats_mx.lock().unwrap();
                        st.0 += written;
                        st.1 += sh_expl;
                        st.2 += sh_iters;
                        let el = t0.elapsed().as_secs_f64().max(1e-6);
                        // The mean is over every shard written so far in this run, not this shard alone.
                        println!(
                            "shard {}/{n_shards} written ({} spots) | {:.2} spots/s | run mean_expl={:.3}% pot | elapsed={el:.1}s",
                            sh.k + 1,
                            written,
                            (st.0 as f64) / el,
                            st.1 / (st.0.max(1) as f64),
                        );
                    }
                });
            }
        });
        // Stopped early (`--stop-file`): keep each unfinished shard's records as a partial file
        // that the next run resumes from.
        if stop_requested() {
            for sh in &pending {
                if sh.remaining.load(Ordering::Acquire) == 0 {
                    continue;
                }
                let results = sh.results.lock().unwrap();
                let done: Vec<(usize, &SpotRecord)> =
                    results.iter().enumerate().filter_map(|(i, r)| r.as_ref().filter(|r| r.finite).map(|r| (i, r))).collect();
                if done.is_empty() {
                    continue;
                }
                let part = format!("{}.partial", sh.final_path);
                let mut data = Vec::with_capacity(32 + done.len() * RECORD_BYTES as usize);
                data.extend_from_slice(&header_bytes(abstraction_id, done.len() as u32, iters, sampler));
                let mut idx = Vec::with_capacity(done.len() * 4);
                for (i, r) in &done {
                    data.extend_from_slice(&r.bytes);
                    idx.extend_from_slice(&(*i as u32).to_le_bytes());
                }
                fs::write(format!("{part}.idx.tmp"), &idx).expect("write partial index");
                fs::write(format!("{part}.tmp"), &data).expect("write partial shard");
                fs::rename(format!("{part}.idx.tmp"), format!("{part}.idx")).expect("rename partial index");
                fs::rename(format!("{part}.tmp"), &part).expect("rename partial shard");
                println!("shard {}/{n_shards}: stopped, saved {} of {} records to {part}", sh.k + 1, done.len(), sh.count);
            }
        }
        let st = stats_mx.into_inner().unwrap();
        measured = st.0;
        sum_expl = st.1;
        sum_iters = st.2;
        total_done += measured;
    }

    let el = t0.elapsed().as_secs_f64();
    let n = measured.max(1) as f64;
    let git_commit = current_git_commit();
    let skipped = SKIPPED_NONFINITE.load(Ordering::Relaxed);
    println!(
        "DONE: {} spots in {:.1}s ({:.2} spots/s, mean_expl={:.3}% pot, mean_iters={:.0}, skipped_nonfinite={skipped}, solver_v{sv}, git={git_commit})",
        total_done, el, (total_done as f64) / el.max(1e-6), sum_expl / n, sum_iters / n
    );
    let manifest = format!(
        "{{\n  \"tool\": \"riverline-datagen\",\n  \"format\": \"RTSD v1\",\n  \"solver_version\": {sv},\n  \"git_commit\": \"{git_commit}\",\n  \"abstraction\": \"{abstraction_name}\",\n  \"abstraction_id\": {abstraction_id},\n  \"spots\": {spots},\n  \"seed_offset\": {seed_offset},\n  \"max_iters\": {iters},\n  \"target_expl_pct_pot\": {target_expl},\n  \"spr_range\": [{spr_min}, {spr_max}],\n  \"pot_range_bb\": [{pot_min}, {pot_max}],\n  \"rake_mode\": \"{}\",\n  \"sampler\": {sampler},\n  \"range_mix_pct\": {{\"realistic_asymmetric\": 30, \"realistic_balanced\": 20, \"recursive\": 30, \"nodelock\": 20}},\n  \"shard_size\": {shard_size},\n  \"mean_expl_pct_pot\": {:.4},\n  \"mean_iters_used\": {:.1},\n  \"skipped_nonfinite\": {skipped},\n  \"elapsed_s\": {el:.1}\n}}\n",
        if rake_mode == 1 { "cash" } else { "none" },
        sum_expl / n, sum_iters / n
    );
    let _ = fs::write(format!("{}.manifest.json", out_path.strip_suffix(".rtsd").unwrap_or(&out_path)), manifest);
}
