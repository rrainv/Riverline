//! Depth-limited Flop DCFR solver backed by a batched Turn-Start CFV neural leaf oracle.
//! Zero external dependencies so it compiles cleanly to both native x86_64 and wasm32.
//!
//! Feature layout matches `tools/train_turn_mlp.py` (`RTSD` v1 / `golden_v1`) bit-for-bit:
//!   `[oop_reach(1326), ip_reach(1326), board_oh(52), ln(1+spr), 1/(1+spr), ln(1+pot)/5, rake_pct, rake_cap/5, paired, max_suit/4]`
//!   Total input dim = 2711 f32 per turn card; batched `[49, 2711]` -> `[49, 2652]`.

use crate::eval::evaluate_seven_codes;
use crate::river::RiverNodeFlat;
use std::sync::atomic::{AtomicBool, Ordering};

pub const NUM_COMBOS_1326: usize = 1326;
pub const TURN_CFV_INPUT_DIM: usize = 2711;
pub const TURN_CFV_OUTPUT_DIM: usize = 2652;

const S4_PERMS: [[u8; 4]; 24] = [
    [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
    [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
    [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
    [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
];

/// `f` of every item, in order; on every core in the desktop build. Each answer depends only on its own
/// item, so the result is the same either way.
fn map_each<T: Sync, U: Send>(items: &[T], f: impl Fn(&T) -> U + Sync + Send) -> Vec<U> {
    #[cfg(feature = "parallel")]
    {
        use rayon::prelude::*;
        items.par_iter().map(f).collect()
    }
    #[cfg(not(feature = "parallel"))]
    items.iter().map(f).collect()
}

#[inline]
fn permute_card(card: u8, perm: &[u8; 4]) -> u8 {
    (card / 4) * 4 + perm[(card % 4) as usize]
}

#[inline]
fn combo_idx_1326(c0: u8, c1: u8) -> usize {
    let (a, b) = if c0 < c1 {
        (c0 as usize, c1 as usize)
    } else {
        (c1 as usize, c0 as usize)
    };
    a * (103 - a) / 2 + (b - a - 1)
}

/// Finds the canonical suit permutation matching `tools/train_turn_mlp.py::board_canonical_and_stabilizer`
/// bit-for-bit: suits are ordered by (card count descending, then sorted ranks descending),
/// picking the first permutation in `S4_PERMS` (lexicographic `itertools.permutations(range(4))`)
/// whose inverse produces non-decreasing suit keys.
pub fn canonical_suit_perm(board: [u8; 4]) -> ([u8; 4], [u8; 4]) {
    let mut suit_ranks: [[u8; 4]; 4] = [[0; 4]; 4];
    let mut suit_counts: [usize; 4] = [0; 4];
    for &c in &board {
        let r = c / 4;
        let s = (c % 4) as usize;
        let cnt = suit_counts[s];
        suit_ranks[s][cnt] = r;
        suit_counts[s] = cnt + 1;
    }
    let mut keys: [[u8; 5]; 4] = [[4, 0, 0, 0, 0]; 4];
    for s in 0..4 {
        let cnt = suit_counts[s];
        suit_ranks[s][..cnt].sort_unstable_by(|a, b| b.cmp(a));
        keys[s][0] = (4 - cnt) as u8;
        for k in 0..cnt {
            keys[s][k + 1] = 13 - suit_ranks[s][k];
        }
    }
    for perm in S4_PERMS {
        let mut inv = [0usize; 4];
        for old_s in 0..4 {
            inv[perm[old_s] as usize] = old_s;
        }
        if keys[inv[0]] <= keys[inv[1]]
            && keys[inv[1]] <= keys[inv[2]]
            && keys[inv[2]] <= keys[inv[3]]
        {
            let mut pb = [
                permute_card(board[0], &perm),
                permute_card(board[1], &perm),
                permute_card(board[2], &perm),
                permute_card(board[3], &perm),
            ];
            pb.sort_unstable();
            return (perm, pb);
        }
    }
    // Unreachable since S4_PERMS covers all 24 permutations.
    let mut sb = board;
    sb.sort_unstable();
    (S4_PERMS[0], sb)
}

/// Batched Turn-Start CFV neural oracle interface.
/// Implementations (e.g. `tract-onnx` in `src-tauri`) receive `[batch_size, 2711]` f32
/// and return `[batch_size, 2652]` f32 (`[oop_cfv(1326), ip_cfv(1326)]` pot-normalized).
pub trait TurnCfvLeafOracle: Send + Sync {
    fn eval_turn_batch(&self, features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String>;

    /// Same as `eval_turn_batch` but may also return one out-of-distribution score per row
    /// (e.g. a Mahalanobis distance computed inside the model graph). Oracles without an OOD
    /// output keep this default, which reports `ood: None`.
    fn eval_turn_batch_scored(&self, features_flat: &[f32], batch_size: usize) -> Result<OracleOutput, String> {
        Ok(OracleOutput { cfvs: self.eval_turn_batch(features_flat, batch_size)?, ood: None })
    }

    /// Several independent batches of `batch_size` rows each, answered in order. An implementation
    /// may run them side by side; every batch must still be evaluated on its own.
    fn eval_turn_batches_scored(&self, batches: &[Vec<f32>], batch_size: usize) -> Result<Vec<OracleOutput>, String> {
        batches.iter().map(|b| self.eval_turn_batch_scored(b, batch_size)).collect()
    }

    /// Answers every leaf of a pass for the hands in play only. An oracle that can leave the other
    /// hands out should; the rest get full rows.
    fn answer_leaves(&self, turns: &TurnQuestions, leaves: &[LeafQuestion]) -> Result<Vec<OracleOutput>, String> {
        answer_from_full_rows(self, turns, leaves)
    }
}

/// `answer_leaves` for an oracle that only takes full rows.
pub fn answer_from_full_rows<O: TurnCfvLeafOracle + ?Sized>(
    oracle: &O,
    turns: &TurnQuestions,
    leaves: &[LeafQuestion],
) -> Result<Vec<OracleOutput>, String> {
    let rows = turns.boards.len();
    let batches: Vec<Vec<f32>> = leaves.iter().map(|leaf| turns.full_rows(leaf)).collect();
    let mut answers = oracle.eval_turn_batches_scored(&batches, rows)?;
    for answer in &mut answers {
        if answer.cfvs.len() < rows * TURN_CFV_OUTPUT_DIM {
            return Err(format!("Turn oracle returned {} floats, expected {}", answer.cfvs.len(), rows * TURN_CFV_OUTPUT_DIM));
        }
        if answer.cfvs.iter().any(|v| !v.is_finite()) {
            return Err("Turn oracle returned a non-finite value".to_string());
        }
        let mut held = vec![0.0f32; rows * 2 * turns.places];
        for (r, hands) in turns.hands.iter().enumerate() {
            for (k, &h) in hands.iter().enumerate() {
                let (to, from) = (r * 2 * turns.places + k, r * TURN_CFV_OUTPUT_DIM + h as usize);
                held[to] = answer.cfvs[from];
                held[to + turns.places] = answer.cfvs[from + NUM_COMBOS_1326];
            }
        }
        answer.cfvs = held;
    }
    Ok(answers)
}

/// The turn boards a flop solve asks about and the hands in play on each, in canonical suits.
#[derive(Clone, Debug, PartialEq)]
pub struct TurnQuestions {
    pub boards: Vec<[u8; 4]>,
    /// Combo numbers in ascending order, one list per board.
    pub hands: Vec<Vec<u16>>,
    /// Length of the longest list; every board gets this many places, spare ones hold zeros.
    pub places: usize,
}

/// One leaf, asked about on every board of a `TurnQuestions`.
pub struct LeafQuestion {
    /// `ln(1+spr), 1/(1+spr), ln(1+pot)/5, rake_pct, rake_cap/5`
    pub scalars: [f32; 5],
    /// `[boards, 2 * places]`: the out of position player's range on that board, then the other's.
    pub ranges: Vec<f32>,
}

/// The two scalars that describe a board: whether it is paired, and its largest suit out of four.
pub fn board_scalars(board: &[u8; 4]) -> [f32; 2] {
    let (mut ranks, mut suits) = ([0u8; 13], [0u8; 4]);
    for &c in board {
        ranks[(c / 4) as usize] += 1;
        suits[(c % 4) as usize] += 1;
    }
    let paired = ranks.iter().any(|&n| n >= 2);
    [if paired { 1.0 } else { 0.0 }, suits.into_iter().max().unwrap_or(1) as f32 / 4.0]
}

impl TurnQuestions {
    /// A leaf in the network's full layout, `[boards, 2711]`.
    fn full_rows(&self, leaf: &LeafQuestion) -> Vec<f32> {
        let mut out = vec![0.0f32; self.boards.len() * TURN_CFV_INPUT_DIM];
        for (r, row) in out.chunks_exact_mut(TURN_CFV_INPUT_DIM).enumerate() {
            let ranges = &leaf.ranges[r * 2 * self.places..(r + 1) * 2 * self.places];
            for (k, &h) in self.hands[r].iter().enumerate() {
                row[h as usize] = ranges[k];
                row[NUM_COMBOS_1326 + h as usize] = ranges[self.places + k];
            }
            let (cards, scalars) = row[2 * NUM_COMBOS_1326..].split_at_mut(52);
            for &c in &self.boards[r] {
                cards[c as usize] = 1.0;
            }
            scalars[..5].copy_from_slice(&leaf.scalars);
            scalars[5..].copy_from_slice(&board_scalars(&self.boards[r]));
        }
        out
    }
}

/// Result of one batched oracle call.
pub struct OracleOutput {
    /// Pot-normalized CFVs: `[batch, 2652]`, or `[boards, 2 * places]` from `answer_leaves`.
    pub cfvs: Vec<f32>,
    /// Optional `[batch]` out-of-distribution scores (higher = further from training data).
    pub ood: Option<Vec<f32>>,
}

/// Axis-aligned box of leaf conditions the oracle was trained on. Leaves outside it are counted.
/// Iterations whose root values are averaged for `root_ev_bb`.
const EV_WINDOW: usize = 30;

#[derive(Clone, Copy, Debug)]
pub struct TrainedBox {
    pub pot_min: f64,
    pub pot_max: f64,
    pub spr_min: f64,
    pub spr_max: f64,
}

/// Counters describing how trustworthy and how expensive a neural flop solve was.
#[derive(Clone, Debug, Default)]
pub struct FlopNeuralStats {
    /// Batched oracle calls actually made.
    pub oracle_calls: u64,
    /// Total rows (turn cards) sent to the oracle.
    pub oracle_rows: u64,
    /// Leaf evaluations served from the leaf cache instead of the oracle.
    pub cache_hits: u64,
    /// Leaf refreshes whose pot or SPR fell outside the trained box.
    pub out_of_box_refreshes: u64,
    /// Largest OOD score seen (0.0 if the oracle reports none).
    pub max_ood: f32,
    /// Rows whose OOD score exceeded the configured threshold.
    pub ood_rows_over_threshold: u64,
    /// Number of times turn-orbit symmetry collapse fell back to all 49 turns due to asymmetric reaches.
    pub symmetry_fallbacks: u64,
}

struct LeafCacheEntry {
    /// Asked for by the pass under way, which has not read it yet.
    fresh: bool,
    oop_snap: Vec<f64>,
    ip_snap: Vec<f64>,
    /// For each player, `[hands, 52]`: what the hand is worth in bb from the start of the flop if that
    /// card comes, zero when it cannot.
    worth: [Vec<f32>; 2],
}

/// How far the ranges at a leaf may move, times the share of play that gets there, before the network
/// is asked again. Chosen on ten exactly solved flops (`docs/SOLVER_PLAN.md`, "Asking the network less").
pub const LEAF_REFRESH_TOLERANCE: f64 = 0.1;

/// Relative L1 distance `sum|a-b| / sum(b)`; 0 when identical, `inf` when `b` has no mass.
fn rel_l1(a: &[f64], b: &[f64]) -> f64 {
    let mut num = 0.0f64;
    let mut den = 0.0f64;
    for (x, y) in a.iter().zip(b.iter()) {
        num += (x - y).abs();
        den += y.abs();
    }
    if num == 0.0 {
        0.0
    } else if den <= 1e-300 {
        f64::INFINITY
    } else {
        num / den
    }
}

/// Lists the hands in play on every board asked about, and notes in each turn card's cache where its
/// hands stand in the list.
fn list_questions(turns: &mut [TurnCardCache], asked: &[usize]) -> TurnQuestions {
    let mut hands = vec![Vec::new(); asked.len()];
    for tc in turns.iter() {
        hands[tc.rep_idx].extend(tc.live_canon_1326.iter().map(|&c| c as u16));
    }
    for list in &mut hands {
        list.sort_unstable();
        list.dedup();
    }
    for tc in turns.iter_mut() {
        let list = &hands[tc.rep_idx];
        tc.place = tc.live_canon_1326.iter().map(|&c| list.partition_point(|&h| (h as usize) < c)).collect();
    }
    TurnQuestions {
        boards: asked.iter().map(|&t| turns[t].canon_board).collect(),
        places: hands.iter().map(Vec::len).max().unwrap_or(0),
        hands,
    }
}

struct TurnCardCache {
    turn_card: u8,
    canon_board: [u8; 4],
    /// Index into `FlopNeuralSolverCore::unique_turn_indices` (symmetry orbit representative).
    rep_idx: usize,
    /// Indices into `flop_card0`/`flop_card1` that are not blocked by `turn_card`.
    live_flop_indices: Vec<usize>,
    /// Corresponding canonical 1326 combo index in the orbit representative's canonical frame.
    live_canon_1326: Vec<usize>,
    /// Canonical 1326 combo index in this turn card's own standalone canonical frame (used if orbit collapse is disabled).
    own_canon_1326: Vec<usize>,
    /// Where each live hand stands in the representative's list of `TurnQuestions::hands`.
    place: Vec<usize>,
}

pub struct FlopNeuralSolverCore {
    pub pot_bb: f64,
    pub eff_stack_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub board: [u8; 3],
    pub flop_card0: Vec<u8>,
    pub flop_card1: Vec<u8>,
    pub r_flop: usize,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub nodes: Vec<RiverNodeFlat>,
    turn_caches: Vec<TurnCardCache>,
    /// Indices into `turn_caches` that are canonical symmetry orbit representatives (`<= 49`).
    unique_turn_indices: Vec<usize>,
    questions: TurnQuestions,
    /// Non-identity symmetry generators mapping flop combo index `i -> sym_combo_maps[g][i]`.
    sym_combo_maps: Vec<Vec<usize>>,
    /// Hands that are the same hand with the suits renamed, in groups of two or more.
    sym_orbits: Vec<Vec<usize>>,
    /// Exact pairwise all-in equity matrix `[r_flop * r_flop]` over all C(45, 2) = 990 disjoint turn+river runouts.
    /// `0.0` for colliding pairs; `(wins + 0.5 * ties) / 990.0` for disjoint pairs. Built lazily on first all-in leaf.
    allin_eq_matrix: Option<Vec<f32>>,
    /// For each player's combo, the total prior of the other player's combos that do not share a card.
    valid_mass: Option<[Vec<f64>; 2]>,
    /// Root expected values `(oop, ip)` in bb of the last iterations, newest last (at most `EV_WINDOW`).
    ev_window: Vec<(f64, f64)>,
    regrets: Vec<Vec<f64>>,
    cum_strat: Vec<Vec<f64>>,
    sigma: Vec<Vec<f64>>,
    iteration: u32,
    leaf_cache: Vec<Option<LeafCacheEntry>>,
    leaf_tol: f64,
    /// Set while `evaluate_average` runs: a pass then plays the average strategy and learns nothing.
    averaging: bool,
    /// Value in bb of each action (action times hand) at every decision, from `evaluate_average`.
    action_values: Vec<Vec<f64>>,
    trained_box: Option<TrainedBox>,
    ood_threshold: Option<f32>,
    /// True when the oracle was trained on raked spots; then rake scalars are fed to it.
    rake_supported: bool,
    /// Cost and trust counters for the most recent solve(s) on this core.
    pub stats: FlopNeuralStats,
}

#[inline]
fn invert_suit_perm(perm: &[u8; 4]) -> [u8; 4] {
    let mut inv = [0u8; 4];
    for s in 0..4usize {
        inv[perm[s] as usize] = s as u8;
    }
    inv
}

#[inline]
fn compose_suit_perm(outer: &[u8; 4], inner: &[u8; 4]) -> [u8; 4] {
    [
        outer[inner[0] as usize],
        outer[inner[1] as usize],
        outer[inner[2] as usize],
        outer[inner[3] as usize],
    ]
}

/// Finds all suit permutations in `S4` that preserve both the flop board set and both priors.
fn flop_symmetry_group(
    board: [u8; 3],
    flop_card0: &[u8],
    flop_card1: &[u8],
    oop_prior: &[f64],
    ip_prior: &[f64],
) -> Vec<[u8; 4]> {
    let mut sorted_board = board;
    sorted_board.sort_unstable();

    let mut idx_of_combo = [usize::MAX; NUM_COMBOS_1326];
    for i in 0..flop_card0.len() {
        idx_of_combo[combo_idx_1326(flop_card0[i], flop_card1[i])] = i;
    }

    let mut syms = Vec::with_capacity(6);
    for perm in S4_PERMS {
        let mut pb = [
            permute_card(board[0], &perm),
            permute_card(board[1], &perm),
            permute_card(board[2], &perm),
        ];
        pb.sort_unstable();
        if pb != sorted_board {
            continue;
        }
        let mut ok = true;
        for i in 0..flop_card0.len() {
            let pc0 = permute_card(flop_card0[i], &perm);
            let pc1 = permute_card(flop_card1[i], &perm);
            let j = idx_of_combo[combo_idx_1326(pc0, pc1)];
            if j == usize::MAX || oop_prior[j] != oop_prior[i] || ip_prior[j] != ip_prior[i] {
                ok = false;
                break;
            }
        }
        if ok {
            syms.push(perm);
        }
    }
    if syms.is_empty() {
        syms.push(S4_PERMS[0]);
    }
    syms
}

impl FlopNeuralSolverCore {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        board: [u8; 3],
        pot_bb: f64,
        eff_stack_bb: f64,
        rake_pct: f64,
        rake_cap_bb: f64,
        flop_card0: Vec<u8>,
        flop_card1: Vec<u8>,
        oop_prior: Vec<f64>,
        ip_prior: Vec<f64>,
        nodes: Vec<RiverNodeFlat>,
    ) -> Self {
        let r_flop = flop_card0.len();
        let mut blocked = [false; 52];
        for &b in &board {
            blocked[b as usize] = true;
        }

        let syms = flop_symmetry_group(board, &flop_card0, &flop_card1, &oop_prior, &ip_prior);
        // Precompute combo index permutation maps for non-identity symmetries (used by runtime symmetry guard)
        let mut idx_of_combo = [usize::MAX; NUM_COMBOS_1326];
        for i in 0..r_flop {
            idx_of_combo[combo_idx_1326(flop_card0[i], flop_card1[i])] = i;
        }
        let mut sym_combo_maps: Vec<Vec<usize>> = Vec::new();
        for &sym in &syms {
            if sym == S4_PERMS[0] {
                continue;
            }
            let mut map = Vec::with_capacity(r_flop);
            for i in 0..r_flop {
                let pc0 = permute_card(flop_card0[i], &sym);
                let pc1 = permute_card(flop_card1[i], &sym);
                map.push(idx_of_combo[combo_idx_1326(pc0, pc1)]);
            }
            sym_combo_maps.push(map);
        }
        let sym_orbits: Vec<Vec<usize>> = (0..r_flop)
            .filter_map(|i| {
                let mut orbit: Vec<usize> = std::iter::once(i).chain(sym_combo_maps.iter().map(|m| m[i])).collect();
                orbit.sort_unstable();
                orbit.dedup();
                (orbit.len() > 1 && orbit[0] == i).then_some(orbit)
            })
            .collect();

        // Map each turn card -> (orbit_rep_turn_card, perm_from_rep_to_turn)
        let mut rep_for_card = [255u8; 52];
        let mut perm_from_rep = [S4_PERMS[0]; 52];
        for turn_card in 0..52u8 {
            if blocked[turn_card as usize] {
                continue;
            }
            let mut best_rep = turn_card;
            let mut best_to_rep = S4_PERMS[0];
            for &sym in &syms {
                let mapped = permute_card(turn_card, &sym);
                if mapped < best_rep {
                    best_rep = mapped;
                    best_to_rep = sym;
                }
            }
            rep_for_card[turn_card as usize] = best_rep;
            perm_from_rep[turn_card as usize] = invert_suit_perm(&best_to_rep);
        }

        let mut unique_turn_indices = Vec::with_capacity(49);
        let mut rep_idx_by_card = [usize::MAX; 52];
        let mut rep_canon_perm = [S4_PERMS[0]; 52];
        let mut rep_canon_board = [[0u8; 4]; 52];

        let mut turn_caches = Vec::with_capacity(49);
        for turn_card in 0..52u8 {
            if blocked[turn_card as usize] {
                continue;
            }
            let b_idx = turn_caches.len();
            let rep_card = rep_for_card[turn_card as usize];
            let rep_idx = if rep_idx_by_card[rep_card as usize] == usize::MAX {
                let idx = unique_turn_indices.len();
                let (cperm, cboard) = canonical_suit_perm([board[0], board[1], board[2], rep_card]);
                rep_canon_perm[rep_card as usize] = cperm;
                rep_canon_board[rep_card as usize] = cboard;
                rep_idx_by_card[rep_card as usize] = idx;
                unique_turn_indices.push(b_idx);
                idx
            } else {
                rep_idx_by_card[rep_card as usize]
            };

            let canon_board = rep_canon_board[rep_card as usize];
            let to_rep = invert_suit_perm(&perm_from_rep[turn_card as usize]);
            let perm = compose_suit_perm(&rep_canon_perm[rep_card as usize], &to_rep);
            let (own_perm, _) = canonical_suit_perm([board[0], board[1], board[2], turn_card]);

            let mut live_flop_indices = Vec::with_capacity(r_flop);
            let mut live_canon_1326 = Vec::with_capacity(r_flop);
            let mut own_canon_1326 = Vec::with_capacity(r_flop);

            for i in 0..r_flop {
                let c0 = flop_card0[i];
                let c1 = flop_card1[i];
                if c0 == turn_card || c1 == turn_card {
                    continue;
                }
                let pc0 = permute_card(c0, &perm);
                let pc1 = permute_card(c1, &perm);
                let oc0 = permute_card(c0, &own_perm);
                let oc1 = permute_card(c1, &own_perm);
                live_flop_indices.push(i);
                live_canon_1326.push(combo_idx_1326(pc0, pc1));
                own_canon_1326.push(combo_idx_1326(oc0, oc1));
            }

            turn_caches.push(TurnCardCache {
                turn_card,
                canon_board,
                rep_idx,
                live_flop_indices,
                live_canon_1326,
                own_canon_1326,
                place: Vec::new(),
            });
        }
        let questions = list_questions(&mut turn_caches, &unique_turn_indices);

        let mut regrets = Vec::with_capacity(nodes.len());
        let mut cum_strat = Vec::with_capacity(nodes.len());
        let mut sigma = Vec::with_capacity(nodes.len());
        for node in &nodes {
            if node.is_terminal {
                regrets.push(Vec::new());
                cum_strat.push(Vec::new());
                sigma.push(Vec::new());
            } else {
                let len = node.action_next.len() * r_flop;
                regrets.push(vec![0.0; len]);
                cum_strat.push(vec![0.0; len]);
                sigma.push(vec![0.0; len]);
            }
        }

        let leaf_cache: Vec<Option<LeafCacheEntry>> = (0..nodes.len()).map(|_| None).collect();

        Self {
            pot_bb,
            eff_stack_bb,
            rake_pct,
            rake_cap_bb,
            // 60 passes with these beat 150 with the usual 0 and 2 (docs/SOLVER_PLAN.md, flop passes).
            alpha: 1.5,
            beta: 0.5,
            gamma: 5.0,
            board,
            flop_card0,
            flop_card1,
            r_flop,
            oop_prior,
            ip_prior,
            nodes,
            turn_caches,
            unique_turn_indices,
            questions,
            sym_combo_maps,
            sym_orbits,
            allin_eq_matrix: None,
            valid_mass: None,
            ev_window: Vec::new(),
            regrets,
            cum_strat,
            sigma,
            iteration: 0,
            leaf_cache,
            leaf_tol: LEAF_REFRESH_TOLERANCE,
            averaging: false,
            action_values: Vec::new(),
            trained_box: None,
            ood_threshold: None,
            rake_supported: false,
            stats: FlopNeuralStats::default(),
        }
    }

    /// Replaces `LEAF_REFRESH_TOLERANCE`. `0.0` asks the network again whenever a range changed at all.
    pub fn set_leaf_refresh_tolerance(&mut self, tol: f64) {
        self.leaf_tol = if tol.is_finite() && tol > 0.0 { tol } else { 0.0 };
    }

    /// Declares the pot/SPR box the oracle was trained on so out-of-box leaves can be counted.
    pub fn set_trained_box(&mut self, b: Option<TrainedBox>) {
        self.trained_box = b;
    }

    /// Declares that the oracle was trained with rake as an input (model metadata `rakeFree: false`).
    /// Without this, raked solves are refused because a rake-free model would ignore the rake.
    pub fn set_rake_supported(&mut self, supported: bool) {
        self.rake_supported = supported;
    }

    /// Sets the OOD score above which a row is counted in `stats.ood_rows_over_threshold`.
    pub fn set_ood_threshold(&mut self, t: Option<f32>) {
        self.ood_threshold = t;
    }

    pub fn unique_turn_count(&self) -> usize {
        self.unique_turn_indices.len()
    }

    /// Disables suit-isomorphic turn collapse, falling back to evaluating all 49 turn cards
    /// independently in their own canonical frames.
    pub fn disable_turn_collapse(&mut self) {
        if self.unique_turn_indices.len() == self.turn_caches.len() {
            return;
        }
        self.unique_turn_indices = (0..self.turn_caches.len()).collect();
        for (b_idx, tc) in self.turn_caches.iter_mut().enumerate() {
            tc.rep_idx = b_idx;
            tc.live_canon_1326 = tc.own_canon_1326.clone();
            tc.canon_board = canonical_suit_perm([self.board[0], self.board[1], self.board[2], tc.turn_card]).1;
        }
        self.questions = list_questions(&mut self.turn_caches, &self.unique_turn_indices);
        self.sym_combo_maps.clear();
        self.sym_orbits.clear();
        for slot in &mut self.leaf_cache {
            *slot = None;
        }
    }

    /// Gives hands that differ only by suit names the same value. The network does not quite: without
    /// this their strategies drift apart and the solve has to ask about every turn card. The result is
    /// equal to the last bit, so nothing built on it can drift either.
    fn level_suits(&self, values: &mut [f64]) {
        for orbit in &self.sym_orbits {
            let mean = orbit.iter().map(|&i| values[i]).sum::<f64>() / orbit.len() as f64;
            for &i in orbit {
                values[i] = mean;
            }
        }
    }

    fn reaches_are_symmetric(&self, oop_reach: &[f64], ip_reach: &[f64]) -> bool {
        const TOL: f64 = 1e-9;
        for map in &self.sym_combo_maps {
            for i in 0..self.r_flop {
                let j = map[i];
                if (oop_reach[i] - oop_reach[j]).abs() > TOL
                    || (ip_reach[i] - ip_reach[j]).abs() > TOL
                {
                    return false;
                }
            }
        }
        true
    }

    /// Lazily builds the exact pairwise all-in equity matrix `[r_flop * r_flop]` over all
    /// `C(49, 2) = 1,176` turn+river boards (`990` disjoint runouts per non-colliding pair).
    fn ensure_allin_eq_matrix(&mut self) {
        if self.allin_eq_matrix.is_some() {
            return;
        }
        let r = self.r_flop;
        let mut blocked = [false; 52];
        for &b in &self.board {
            blocked[b as usize] = true;
        }
        let mut deck = Vec::with_capacity(49);
        for c in 0..52u8 {
            if !blocked[c as usize] {
                deck.push(c);
            }
        }
        // `2 * wins + ties` of each hand against the hands before it (at most 2 * 990, fits in u16).
        let runouts: Vec<(u8, u8)> =
            deck.iter().enumerate().flat_map(|(i, &t)| deck[i + 1..].iter().map(move |&rc| (t, rc))).collect();
        let board = self.board;
        let (card0, card1) = (&self.flop_card0, &self.flop_card1);
        let count = |runouts: &&[(u8, u8)]| {
            const DEAD: u16 = u16::MAX;
            let mut acc = vec![0u16; r * r];
            let (mut scores, mut order, mut places) = (vec![0u64; r], Vec::with_capacity(r), vec![DEAD; r]);
            for &(tc, rc) in runouts.iter() {
                order.clear();
                places.fill(DEAD);
                for i in 0..r {
                    let (c0, c1) = (card0[i], card1[i]);
                    if c0 != tc && c1 != tc && c0 != rc && c1 != rc {
                        scores[i] = evaluate_seven_codes([c0, c1, board[0], board[1], board[2], tc, rc]);
                        order.push(i);
                    }
                }
                // Equal hands get equal places, so whole rows can be compared at once.
                order.sort_unstable_by_key(|&i| scores[i]);
                let mut place = 0u16;
                for (k, &i) in order.iter().enumerate() {
                    if k > 0 && scores[i] != scores[order[k - 1]] {
                        place += 1;
                    }
                    places[i] = place;
                }
                for i in (0..r).filter(|&i| places[i] != DEAD) {
                    let mine = places[i];
                    for (a, &p) in acc[i * r..i * r + i].iter_mut().zip(&places) {
                        *a += u16::from(p < mine) + u16::from(p <= mine);
                    }
                }
            }
            acc
        };
        let shares: Vec<&[(u8, u8)]> = runouts.chunks(runouts.len().div_ceil(16)).collect();
        let mut acc = vec![0u16; r * r];
        for part in map_each(&shares, count) {
            acc.iter_mut().zip(&part).for_each(|(a, p)| *a += p);
        }

        // To exact f32 equity in [0, 1]; pairs that share a card stay zero.
        const POINTS: u16 = 2 * 990;
        let mut eq = vec![0.0f32; r * r];
        for i in 0..r {
            for j in 0..i {
                let shared = [card0[j], card1[j]].iter().any(|&c| c == card0[i] || c == card1[i]);
                if !shared {
                    let points = acc[i * r + j];
                    eq[i * r + j] = f32::from(points) / f32::from(POINTS);
                    eq[j * r + i] = f32::from(POINTS - points) / f32::from(POINTS);
                }
            }
        }
        self.allin_eq_matrix = Some(eq);
    }

    pub fn iteration(&self) -> u32 {
        self.iteration
    }

    #[inline]
    fn compute_rake(&self, total_pot: f64, has_action: bool) -> f64 {
        if self.rake_pct > 0.0 && has_action {
            let cap = if self.rake_cap_bb > 0.0 {
                self.rake_cap_bb
            } else {
                total_pot
            };
            (total_pot * self.rake_pct).min(cap)
        } else {
            0.0
        }
    }

    fn eval_fold_terminal(
        &self,
        node: &RiverNodeFlat,
        traverser: u8,
        opp_reach: &[f64],
        out_cfv: &mut [f64],
    ) {
        let mut card_sum = [0.0f64; 52];
        let mut total_x = 0.0f64;
        for j in 0..self.r_flop {
            let x = opp_reach[j];
            if x == 0.0 {
                continue;
            }
            total_x += x;
            card_sum[self.flop_card0[j] as usize] += x;
            card_sum[self.flop_card1[j] as usize] += x;
        }
        let total_pot = self.pot_bb + node.invest0 + node.invest1;
        let rake_bb = self.compute_rake(total_pot, node.invest0 > 0.0 || node.invest1 > 0.0);
        let payoff = if node.player == 0 {
            if traverser == 0 {
                -node.invest0
            } else {
                self.pot_bb + node.invest0 - rake_bb
            }
        } else if traverser == 0 {
            self.pot_bb + node.invest1 - rake_bb
        } else {
            -node.invest1
        };
        for i in 0..self.r_flop {
            let valid_opp = total_x
                - card_sum[self.flop_card0[i] as usize]
                - card_sum[self.flop_card1[i] as usize]
                + opp_reach[i];
            out_cfv[i] = payoff * valid_opp;
        }
    }

    /// What to ask the network about one non-all-in flop showdown leaf.
    fn leaf_question(&self, node_id: usize, oop_reach: &[f64], ip_reach: &[f64]) -> LeafQuestion {
        let commit = self.nodes[node_id].invest0;
        let pot_at_turn = self.pot_bb + commit * 2.0;
        let rem_stack = (self.eff_stack_bb - commit).max(0.0);
        let spr = rem_stack / pot_at_turn.max(1e-6);
        let spr_f = spr as f32;
        let s0 = (1.0f32 + spr_f).ln();
        let s1 = 1.0f32 / (1.0f32 + spr_f);
        let s2 = (1.0f32 + (pot_at_turn as f32)).ln() / 5.0f32;
        // Rake scalars are fed only to an oracle trained with rake (guarded in `step_iterations_cancellable`).
        let (s3, s4) = if self.rake_supported {
            (self.rake_pct as f32, (self.rake_cap_bb as f32) / 5.0f32)
        } else {
            (0.0f32, 0.0f32)
        };
        let places = self.questions.places;
        let mut ranges = vec![0.0f32; self.unique_turn_indices.len() * 2 * places];

        for (u_idx, &tc_idx) in self.unique_turn_indices.iter().enumerate() {
            let tc = &self.turn_caches[tc_idx];
            let row = &mut ranges[u_idx * 2 * places..(u_idx + 1) * 2 * places];
            let mut oop_sum = 0.0f64;
            let mut ip_sum = 0.0f64;
            for &fi in &tc.live_flop_indices {
                oop_sum += oop_reach[fi];
                ip_sum += ip_reach[fi];
            }
            // Zero-reach prior floor: never feed an all-zero range to the neural net (falls back to
            // normalized live prior when a player has zero reach at a leaf).
            let (oop_src, inv_oop) = if oop_sum > 1e-12 {
                (oop_reach, 1.0 / oop_sum)
            } else {
                let mut ps = 0.0f64;
                for &fi in &tc.live_flop_indices {
                    ps += self.oop_prior[fi];
                }
                (self.oop_prior.as_slice(), if ps > 1e-12 { 1.0 / ps } else { 0.0 })
            };
            let (ip_src, inv_ip) = if ip_sum > 1e-12 {
                (ip_reach, 1.0 / ip_sum)
            } else {
                let mut ps = 0.0f64;
                for &fi in &tc.live_flop_indices {
                    ps += self.ip_prior[fi];
                }
                (self.ip_prior.as_slice(), if ps > 1e-12 { 1.0 / ps } else { 0.0 })
            };

            for (&fi, &at) in tc.live_flop_indices.iter().zip(&tc.place) {
                row[at] = (oop_src[fi] * inv_oop) as f32;
                row[places + at] = (ip_src[fi] * inv_ip) as f32;
            }
        }
        LeafQuestion { scalars: [s0, s1, s2, s3, s4], ranges }
    }

    /// Checks one oracle answer, counts it and keeps it as the leaf's values.
    fn store_leaf(
        &mut self,
        node_id: usize,
        oop_reach: &[f64],
        ip_reach: &[f64],
        out: OracleOutput,
    ) -> Result<(), String> {
        let commit = self.nodes[node_id].invest0;
        let pot_at_turn = self.pot_bb + commit * 2.0;
        let spr = (self.eff_stack_bb - commit).max(0.0) / pot_at_turn.max(1e-6);
        if let Some(bx) = self.trained_box {
            if pot_at_turn < bx.pot_min || pot_at_turn > bx.pot_max || spr < bx.spr_min || spr > bx.spr_max {
                self.stats.out_of_box_refreshes += 1;
            }
        }
        let n_unique = self.unique_turn_indices.len();
        let places = self.questions.places;
        if out.cfvs.len() < n_unique * 2 * places {
            return Err(format!(
                "Turn oracle returned {} floats, expected {}",
                out.cfvs.len(),
                n_unique * 2 * places
            ));
        }
        if out.cfvs.iter().any(|v| !v.is_finite()) {
            return Err("Turn oracle returned a non-finite value".to_string());
        }
        self.stats.oracle_calls += 1;
        self.stats.oracle_rows += n_unique as u64;
        if let Some(ood) = &out.ood {
            for &sc in ood.iter().take(n_unique) {
                if sc.is_finite() && sc > self.stats.max_ood {
                    self.stats.max_ood = sc;
                }
                if let Some(th) = self.ood_threshold {
                    if !sc.is_finite() || sc > th {
                        self.stats.ood_rows_over_threshold += 1;
                    }
                }
            }
        }
        // Keep each value physically possible, `[-stack behind, pot + stack behind]`, then count from
        // the start of the flop.
        let behind = (self.eff_stack_bb - commit).max(0.0);
        let r = self.r_flop;
        let worth = [0, places].map(|player| {
            let mut worth = vec![0.0f32; r * 52];
            for tc in &self.turn_caches {
                let answers = &out.cfvs[tc.rep_idx * 2 * places + player..][..places];
                for (&fi, &at) in tc.live_flop_indices.iter().zip(&tc.place) {
                    let value = (answers[at] as f64 * pot_at_turn).clamp(-behind, pot_at_turn + behind) - commit;
                    worth[fi * 52 + tc.turn_card as usize] = value as f32;
                }
            }
            worth
        });
        self.leaf_cache[node_id] = Some(LeafCacheEntry {
            oop_snap: oop_reach.to_vec(),
            ip_snap: ip_reach.to_vec(),
            fresh: true,
            worth,
        });
        Ok(())
    }

    /// The strategy a pass plays at a node: regret matching, or the average strategy while evaluating.
    fn fill_sigma(&mut self, node_id: usize) {
        if self.averaging {
            self.sigma[node_id] = self.avg_strategy_for_node(node_id);
            return;
        }
        let r = self.r_flop;
        let na = self.nodes[node_id].action_next.len();
        let reg = &self.regrets[node_id];
        let sig = &mut self.sigma[node_id];
        let uniform = 1.0 / (na as f64);
        let mut sums = vec![0.0f64; r];
        for row in reg.chunks_exact(r.max(1)) {
            sums.iter_mut().zip(row).for_each(|(s, v)| *s += v.max(0.0));
        }
        for (out, row) in sig.chunks_exact_mut(r.max(1)).zip(reg.chunks_exact(r.max(1))) {
            for ((o, v), sum) in out.iter_mut().zip(row).zip(&sums) {
                *o = if *sum < f64::MIN_POSITIVE { uniform } else { v.max(0.0) / sum };
            }
        }
    }

    fn leaf_is_current(&self, node_id: usize, oop_reach: &[f64], ip_reach: &[f64]) -> bool {
        // How far the ranges have moved, counted by how often the pot gets here: a line that one hand
        // in a hundred takes can move a lot before its value matters.
        let share = |reach: &[f64], root: &[f64]| reach.iter().sum::<f64>() / root.iter().sum::<f64>().max(1e-300);
        let weight = share(oop_reach, &self.oop_prior).max(share(ip_reach, &self.ip_prior));
        self.leaf_cache[node_id].as_ref().is_some_and(|e| {
            weight * (rel_l1(oop_reach, &e.oop_snap) + rel_l1(ip_reach, &e.ip_snap)) <= self.leaf_tol
        })
    }

    /// The neural leaves this pass will reach, with the reach of both players at each, when the
    /// stored values no longer match. A pass reads each node's strategy before it changes that
    /// node's regrets, so these are exactly the inputs the pass itself would compute.
    fn collect_stale_leaves(
        &mut self,
        node_id: usize,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        out: &mut Vec<(usize, Vec<f64>, Vec<f64>)>,
    ) {
        let node = &self.nodes[node_id];
        if node.is_terminal {
            let neural = node.terminal_reason != 0 && (self.eff_stack_bb - node.invest0).max(0.0) > 0.05;
            if neural && !self.leaf_is_current(node_id, oop_reach, ip_reach) {
                out.push((node_id, oop_reach.to_vec(), ip_reach.to_vec()));
            }
            return;
        }
        let player = node.player;
        let children = node.action_next.clone();
        self.fill_sigma(node_id);
        let r = self.r_flop;
        for (a, child) in children.into_iter().enumerate() {
            let oop_acts = (player == traverser) == (traverser == 0);
            let acting = if oop_acts { oop_reach } else { ip_reach };
            let next: Vec<f64> = (0..r).map(|i| acting[i] * self.sigma[node_id][a * r + i]).collect();
            if oop_acts {
                self.collect_stale_leaves(child, traverser, &next, ip_reach, out);
            } else {
                self.collect_stale_leaves(child, traverser, oop_reach, &next, out);
            }
        }
    }

    /// Asks the oracle for every leaf of the coming pass at once, so it can work on them together.
    fn refresh_leaves(
        &mut self,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        oracle: &dyn TurnCfvLeafOracle,
    ) -> Result<(), String> {
        let mut stale = Vec::new();
        self.collect_stale_leaves(0, traverser, oop_reach, ip_reach, &mut stale);
        if stale.is_empty() {
            return Ok(());
        }
        // Runtime symmetry guard (F4): if reaches ever diverge across a symmetry orbit,
        // fall back cleanly to evaluating all 49 turn cards independently.
        if !self.sym_combo_maps.is_empty()
            && stale.iter().any(|(_, oop, ip)| !self.reaches_are_symmetric(oop, ip))
        {
            self.stats.symmetry_fallbacks += 1;
            self.disable_turn_collapse();
            // That emptied the cache, so every leaf has to be asked for again.
            stale.clear();
            self.collect_stale_leaves(0, traverser, oop_reach, ip_reach, &mut stale);
        }
        let leaves = map_each(&stale, |(id, oop, ip)| self.leaf_question(*id, oop, ip));
        let outputs = oracle.answer_leaves(&self.questions, &leaves)?;
        if outputs.len() != stale.len() {
            return Err(format!("Turn oracle answered {} of {} batches", outputs.len(), stale.len()));
        }
        for ((id, oop, ip), out) in stale.iter().zip(outputs) {
            self.store_leaf(*id, oop, ip, out)?;
        }
        Ok(())
    }

    /// One neural turn leaf for `traverser`, priced against the ranges as they are now. The answer is
    /// from this pass, or an earlier one that was close enough to reuse.
    fn eval_neural_turn_leaf(
        &mut self,
        node_id: usize,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        out_cfv: &mut [f64],
    ) -> Result<(), String> {
        let entry = self.leaf_cache[node_id].as_mut().ok_or("leaf cache missing")?;
        if !std::mem::take(&mut entry.fresh) {
            self.stats.cache_hits += 1;
        }
        let entry = self.leaf_cache[node_id].as_ref().ok_or("leaf cache missing")?;
        let opp_reach = if traverser == 0 { ip_reach } else { oop_reach };
        self.price_leaf(&entry.worth[traverser as usize], opp_reach, out_cfv);
        Ok(())
    }

    /// Sums `worth` over the turn cards, each times the opponent's hands that can still be there.
    fn price_leaf(&self, worth: &[f32], opp_reach: &[f64], out_cfv: &mut [f64]) {
        // Every disjoint (hero, villain) pair leaves exactly 52 - 3 (flop) - 2 (hero) - 2 (villain) = 45
        // live turn cards, matching fold weight 1.0.
        const LIVE_TURNS: f64 = 45.0;
        let mut total = 0.0f64;
        let mut by_card = [0.0f64; 52];
        let mut by_cards = [[0.0f64; 52]; 52];
        for ((&x, &c0), &c1) in opp_reach.iter().zip(&self.flop_card0).zip(&self.flop_card1) {
            let (c0, c1) = (c0 as usize, c1 as usize);
            total += x;
            by_card[c0] += x;
            by_card[c1] += x;
            by_cards[c0][c1] += x;
            by_cards[c1][c0] += x;
        }
        if total <= 1e-12 {
            out_cfv.fill(0.0);
            return;
        }
        for (i, (out, worth)) in out_cfv.iter_mut().zip(worth.chunks_exact(52)).enumerate() {
            let (c0, c1) = (self.flop_card0[i] as usize, self.flop_card1[i] as usize);
            let unblocked = total - by_card[c0] - by_card[c1] + opp_reach[i];
            // The turn card takes away the hands that hold it; those that also hold one of the hero's
            // cards were gone already. Four sums side by side, which the compiler can do at once.
            let (with0, with1) = (&by_cards[c0], &by_cards[c1]);
            let mut sums = [0.0f64; 4];
            for (quad, w) in worth.chunks_exact(4).enumerate() {
                for k in 0..4 {
                    let card = quad * 4 + k;
                    sums[k] += w[k] as f64 * (unblocked - by_card[card] + with0[card] + with1[card]);
                }
            }
            *out = (sums[0] + sums[1] + sums[2] + sums[3]) / LIVE_TURNS;
        }
    }

    /// Exact all-in showdown over all C(45, 2) = 990 disjoint turn+river runouts per pair (F2 & F3).
    /// Because `tie_payoff == 0.5 * (win_payoff + lose_payoff)` even with rake, a single exact
    /// pairwise equity matrix `eq[i, j] = (wins + 0.5 * ties) / 990` is exact and suit-equivariant.
    fn eval_all_in_leaf(
        &mut self,
        node: &RiverNodeFlat,
        opp_reach: &[f64],
        out_cfv: &mut [f64],
    ) {
        self.ensure_allin_eq_matrix();
        let commit = node.invest0;
        let total_pot = self.pot_bb + commit * 2.0;
        let rake_bb = self.compute_rake(total_pot, true);
        let win_payoff = self.pot_bb + commit - rake_bb;
        let lose_payoff = -commit;
        let span = win_payoff - lose_payoff;

        let mut card_sum = [0.0f64; 52];
        let mut total_x = 0.0f64;
        for j in 0..self.r_flop {
            let x = opp_reach[j];
            if x <= 0.0 {
                continue;
            }
            total_x += x;
            card_sum[self.flop_card0[j] as usize] += x;
            card_sum[self.flop_card1[j] as usize] += x;
        }
        if total_x <= 1e-12 {
            out_cfv.fill(0.0);
            return;
        }

        // Two hands that can meet share the pot, so what the hero wins is what each opponent does not:
        // adding up the opponents' rows reads the table in order and skips hands nobody holds.
        let r = self.r_flop;
        let Some(eq) = self.allin_eq_matrix.as_ref() else { return };
        let mut theirs = vec![0.0f64; r];
        let held: Vec<usize> = (0..r).filter(|&j| opp_reach[j] > 0.0).collect();
        let row = |j: usize| &eq[j * r..(j + 1) * r];
        // Four rows at a time: the running sums are read and written a quarter as often.
        let mut fours = held.chunks_exact(4);
        for four in &mut fours {
            let [x0, x1, x2, x3] = [0, 1, 2, 3].map(|k| opp_reach[four[k]]);
            let rows = row(four[0]).iter().zip(row(four[1])).zip(row(four[2])).zip(row(four[3]));
            for (t, (((e0, e1), e2), e3)) in theirs.iter_mut().zip(rows) {
                *t += x0 * f64::from(*e0) + x1 * f64::from(*e1) + x2 * f64::from(*e2) + x3 * f64::from(*e3);
            }
        }
        for &j in fours.remainder() {
            theirs.iter_mut().zip(row(j)).for_each(|(t, e)| *t += opp_reach[j] * f64::from(*e));
        }
        for (i, out) in out_cfv.iter_mut().enumerate() {
            let valid_opp = total_x - card_sum[self.flop_card0[i] as usize] - card_sum[self.flop_card1[i] as usize] + opp_reach[i];
            *out = if valid_opp <= 0.0 { 0.0 } else { valid_opp * win_payoff - span * theirs[i] };
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn traverse(
        &mut self,
        node_id: usize,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        out_cfv: &mut [f64],
    ) -> Result<(), String> {
        let node = self.nodes[node_id].clone();
        if node.is_terminal {
            if node.terminal_reason == 0 {
                let opp = if traverser == 0 { ip_reach } else { oop_reach };
                self.eval_fold_terminal(&node, traverser, opp, out_cfv);
                self.level_suits(out_cfv);
                return Ok(());
            }
            let rem_stack = (self.eff_stack_bb - node.invest0).max(0.0);
            if rem_stack <= 0.05 {
                let opp = if traverser == 0 { ip_reach } else { oop_reach };
                self.eval_all_in_leaf(&node, opp, out_cfv);
                self.level_suits(out_cfv);
                return Ok(());
            }
            self.eval_neural_turn_leaf(node_id, traverser, oop_reach, ip_reach, out_cfv)?;
            self.level_suits(out_cfv);
            return Ok(());
        }

        let r = self.r_flop;
        let na = node.action_next.len();
        self.fill_sigma(node_id);

        let sig_copy = self.sigma[node_id].clone();
        out_cfv.fill(0.0);

        if node.player == traverser {
            let mut action_cfvs = vec![vec![0.0f64; r]; na];
            let own_reach = if traverser == 0 { oop_reach } else { ip_reach };
            for a in 0..na {
                let base = a * r;
                let mut next_own = vec![0.0f64; r];
                for i in 0..r {
                    let ow = own_reach[i] * sig_copy[base + i];
                    next_own[i] = ow;
                }
                if !self.averaging {
                    for i in 0..r {
                        self.cum_strat[node_id][base + i] += strat_weight * next_own[i];
                    }
                }
                let child_id = node.action_next[a];
                if traverser == 0 {
                    self.traverse(child_id, traverser, &next_own, ip_reach, pos_disc, neg_disc, strat_weight, &mut action_cfvs[a])?;
                } else {
                    self.traverse(child_id, traverser, oop_reach, &next_own, pos_disc, neg_disc, strat_weight, &mut action_cfvs[a])?;
                }
                for i in 0..r {
                    out_cfv[i] += sig_copy[base + i] * action_cfvs[a][i];
                }
            }
            if self.averaging {
                let opp_reach = if traverser == 0 { ip_reach } else { oop_reach };
                self.action_values[node_id] = self.per_opponent_hand(&action_cfvs, opp_reach);
                return Ok(());
            }
            let reg = &mut self.regrets[node_id];
            for a in 0..na {
                let base = a * r;
                for i in 0..r {
                    let prev = reg[base + i];
                    let disc = if prev >= 0.0 { prev * pos_disc } else { prev * neg_disc };
                    reg[base + i] = disc + (action_cfvs[a][i] - out_cfv[i]);
                }
            }
        } else {
            let opp_reach = if traverser == 0 { ip_reach } else { oop_reach };
            let mut child_cfv = vec![0.0f64; r];
            for a in 0..na {
                let base = a * r;
                let mut next_opp = vec![0.0f64; r];
                for j in 0..r {
                    next_opp[j] = opp_reach[j] * sig_copy[base + j];
                }
                let child_id = node.action_next[a];
                if traverser == 0 {
                    self.traverse(child_id, traverser, oop_reach, &next_opp, pos_disc, neg_disc, strat_weight, &mut child_cfv)?;
                } else {
                    self.traverse(child_id, traverser, &next_opp, ip_reach, pos_disc, neg_disc, strat_weight, &mut child_cfv)?;
                }
                for i in 0..r {
                    out_cfv[i] += child_cfv[i];
                }
            }
        }
        Ok(())
    }

    pub fn step_iterations(&mut self, count: u32, oracle: &dyn TurnCfvLeafOracle) -> Result<(), String> {
        let never = AtomicBool::new(false);
        self.step_iterations_cancellable(count, oracle, &never).map(|_| ())
    }

    /// Runs up to `count` DCFR iterations, checking `cancel` before each one.
    /// Returns the number of iterations actually completed in this call.
    pub fn step_iterations_cancellable(
        &mut self,
        count: u32,
        oracle: &dyn TurnCfvLeafOracle,
        cancel: &AtomicBool,
    ) -> Result<u32, String> {
        if (self.rake_pct > 0.0 || self.rake_cap_bb > 0.0) && !self.rake_supported {
            return Err(
                "The neural turn oracle is rake-free (trained at rake 0); a raked flop solve is unavailable."
                    .to_string(),
            );
        }
        let mut cfv = vec![0.0f64; self.r_flop];
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let mut done = 0u32;
        for _ in 0..count {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            self.iteration += 1;
            let t = self.iteration as f64;
            let pos_disc = if self.iteration == 1 {
                1.0
            } else {
                let tm1_a = (t - 1.0).powf(self.alpha);
                tm1_a / (tm1_a + 1.0)
            };
            let neg_disc = if self.iteration == 1 {
                1.0
            } else if self.beta == 0.0 {
                0.5
            } else {
                let tm1_b = (t - 1.0).powf(self.beta);
                tm1_b / (tm1_b + 1.0)
            };
            // Telescoped DCFR average-strategy weight (`t^gamma`) matching `turn.rs`/`river.rs` (F5).
            let strat_w = t.powf(self.gamma);
            self.refresh_leaves(0, &oop_p, &ip_p, oracle)?;
            self.traverse(0, 0, &oop_p, &ip_p, pos_disc, neg_disc, strat_w, &mut cfv)?;
            let ev_oop = self.root_value(0, &cfv);
            // One answer covers both players, so the second player's turn reuses it, priced against
            // the ranges as they are now. At zero tolerance every player asks afresh.
            if self.leaf_tol == 0.0 {
                self.refresh_leaves(1, &oop_p, &ip_p, oracle)?;
            }
            self.traverse(0, 1, &oop_p, &ip_p, pos_disc, neg_disc, strat_w, &mut cfv)?;
            let ev_ip = self.root_value(1, &cfv);
            self.ev_window.push((ev_oop, ev_ip));
            if self.ev_window.len() > EV_WINDOW {
                self.ev_window.remove(0);
            }
            done += 1;
        }
        Ok(done)
    }

    fn ensure_valid_mass(&mut self) {
        if self.valid_mass.is_some() {
            return;
        }
        let r = self.r_flop;
        let mut oop = vec![0.0; r];
        let mut ip = vec![0.0; r];
        for i in 0..r {
            let (a0, a1) = (self.flop_card0[i], self.flop_card1[i]);
            for j in 0..r {
                let (b0, b1) = (self.flop_card0[j], self.flop_card1[j]);
                if a0 == b0 || a0 == b1 || a1 == b0 || a1 == b1 {
                    continue;
                }
                oop[i] += self.ip_prior[j];
                ip[i] += self.oop_prior[j];
            }
        }
        self.valid_mass = Some([oop, ip]);
    }

    /// Root value in bb for `player` from counterfactual values `cfv`: prior-weighted, divided by the
    /// weight of opponent hands that can coexist with each of the player's hands.
    fn root_value(&mut self, player: usize, cfv: &[f64]) -> f64 {
        self.ensure_valid_mass();
        let vm = &self.valid_mass.as_ref().expect("valid mass built")[player];
        let prior = if player == 0 { &self.oop_prior } else { &self.ip_prior };
        let (mut num, mut den) = (0.0, 0.0);
        for i in 0..self.r_flop {
            num += prior[i] * cfv[i];
            den += prior[i] * vm[i];
        }
        if den > 1e-12 { num / den } else { 0.0 }
    }

    /// Expected value in bb of each player at the flop root, averaged over the last iterations of the
    /// solve (the strategy is still moving, so this is an estimate that tightens with iterations).
    pub fn root_ev_bb(&self) -> Option<(f64, f64)> {
        if self.ev_window.is_empty() {
            return None;
        }
        let n = self.ev_window.len() as f64;
        let (a, b) = self.ev_window.iter().fold((0.0, 0.0), |acc, v| (acc.0 + v.0, acc.1 + v.1));
        Some((a / n, b / n))
    }

    /// Equity (0 to 1) of the out-of-position range against the in-position range if every hand were
    /// all-in on this flop, exact over all turn and river cards (the pair equity matrix).
    pub fn range_equity_oop(&mut self) -> f64 {
        self.ensure_allin_eq_matrix();
        let eq = self.allin_eq_matrix.as_ref().expect("equity matrix built");
        let r = self.r_flop;
        let (mut num, mut den) = (0.0, 0.0);
        for i in 0..r {
            for j in 0..r {
                let (a0, a1) = (self.flop_card0[i], self.flop_card1[i]);
                let (b0, b1) = (self.flop_card0[j], self.flop_card1[j]);
                if a0 == b0 || a0 == b1 || a1 == b0 || a1 == b1 {
                    continue;
                }
                let w = self.oop_prior[i] * self.ip_prior[j];
                num += w * eq[i * r + j] as f64;
                den += w;
            }
        }
        if den > 1e-12 { num / den } else { 0.5 }
    }

    /// Counterfactual values divided by the weight of the opponent hands each hand can face, laid out
    /// as action times hand. A hand that can face none has no value and reads NaN.
    fn per_opponent_hand(&self, action_cfvs: &[Vec<f64>], opp_reach: &[f64]) -> Vec<f64> {
        let mut card_sum = [0.0f64; 52];
        let mut total = 0.0f64;
        for (j, &x) in opp_reach.iter().enumerate() {
            total += x;
            card_sum[self.flop_card0[j] as usize] += x;
            card_sum[self.flop_card1[j] as usize] += x;
        }
        let mut out = Vec::with_capacity(action_cfvs.len() * self.r_flop);
        for cfv in action_cfvs {
            out.extend(cfv.iter().enumerate().map(|(i, v)| {
                let mass = total - card_sum[self.flop_card0[i] as usize] - card_sum[self.flop_card1[i] as usize]
                    + opp_reach[i];
                if mass > 1e-9 { v / mass } else { f64::NAN }
            }));
        }
        out
    }

    /// Works out what every action is worth with both players on the finished average strategy.
    /// Costs about one pass. Call it once the solve is done; `action_values_for_node` reads it.
    pub fn evaluate_average(&mut self, oracle: &dyn TurnCfvLeafOracle) -> Result<(), String> {
        let oop = self.oop_prior.clone();
        let ip = self.ip_prior.clone();
        let mut cfv = vec![0.0f64; self.r_flop];
        let tolerance = std::mem::replace(&mut self.leaf_tol, 0.0);
        self.averaging = true;
        self.action_values = vec![Vec::new(); self.nodes.len()];
        let result = (0..2u8).try_for_each(|player| {
            self.refresh_leaves(player, &oop, &ip, oracle)?;
            self.traverse(0, player, &oop, &ip, 1.0, 1.0, 0.0, &mut cfv)
        });
        self.averaging = false;
        self.leaf_tol = tolerance;
        if result.is_err() {
            self.action_values = Vec::new();
        }
        result
    }

    /// Value in bb of each action at a decision (action times hand), counted from the start of the
    /// flop, so a fold is worth minus what the player has put in. `None` before `evaluate_average`.
    pub fn action_values_for_node(&self, node_id: usize) -> Option<&[f64]> {
        self.action_values.get(node_id).filter(|v| !v.is_empty()).map(|v| v.as_slice())
    }

    pub fn avg_strategy_for_node(&self, node_id: usize) -> Vec<f64> {
        let node = &self.nodes[node_id];
        let na = node.action_next.len();
        let r = self.r_flop;
        let cs = &self.cum_strat[node_id];
        let mut out = vec![0.0f64; na * r];
        let uniform = 1.0 / (na.max(1) as f64);
        for i in 0..r {
            let mut sum = 0.0;
            for a in 0..na {
                sum += cs[a * r + i];
            }
            if sum <= 1e-12 {
                for a in 0..na {
                    out[a * r + i] = uniform;
                }
            } else {
                let inv = 1.0 / sum;
                for a in 0..na {
                    out[a * r + i] = cs[a * r + i] * inv;
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::turn::build_street_tree;

    struct UniformZeroSumOracle;
    impl TurnCfvLeafOracle for UniformZeroSumOracle {
        fn eval_turn_batch(&self, _features_flat: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
            // Every combo expects 0.5 pot (fair 50/50 split)
            Ok(vec![0.5f32; batch_size * TURN_CFV_OUTPUT_DIM])
        }
    }

    #[test]
    fn flop_neural_solver_converges_with_mock_oracle() {
        let board = [48u8, 28u8, 8u8]; // As 9s 4s
        let mut blocked = [false; 52];
        for &b in &board { blocked[b as usize] = true; }
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 40..52u8 {
            if blocked[c0 as usize] { continue; }
            for c1 in (c0 + 1)..52u8 {
                if blocked[c1 as usize] { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true);
        let mut solver = FlopNeuralSolverCore::new(
            board, 10.0, 50.0, 0.0, 0.0,
            fc0, fc1, prior.clone(), prior, nodes,
        );
        solver.step_iterations(5, &UniformZeroSumOracle).unwrap();
        assert_eq!(solver.iteration(), 5);
        let strat = solver.avg_strategy_for_node(0);
        assert_eq!(strat.len(), solver.nodes[0].action_next.len() * n);
        for i in 0..n {
            let mut sum = 0.0;
            for a in 0..solver.nodes[0].action_next.len() {
                sum += strat[a * n + i];
            }
            assert!((sum - 1.0).abs() < 1e-6);
        }
    }

    #[test]
    fn action_values_follow_the_average_strategy_and_leave_it_alone() {
        let board = [48u8, 28u8, 8u8];
        let (mut fc0, mut fc1) = (Vec::new(), Vec::new());
        for c0 in 36..52u8 {
            for c1 in (c0 + 1)..52u8 {
                if !board.contains(&c0) && !board.contains(&c1) {
                    fc0.push(c0);
                    fc1.push(c1);
                }
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true);
        let mut solver =
            FlopNeuralSolverCore::new(board, 10.0, 50.0, 0.0, 0.0, fc0, fc1, prior.clone(), prior, nodes);
        solver.step_iterations(20, &UniformZeroSumOracle).unwrap();
        assert!(solver.action_values_for_node(0).is_none());
        let before: Vec<_> = (0..solver.nodes.len()).map(|id| solver.avg_strategy_for_node(id)).collect();
        solver.evaluate_average(&UniformZeroSumOracle).unwrap();
        let after: Vec<_> = (0..solver.nodes.len()).map(|id| solver.avg_strategy_for_node(id)).collect();
        assert_eq!(before, after);
        let mut folds = 0;
        for id in 0..solver.nodes.len() {
            let node = solver.nodes[id].clone();
            if node.is_terminal {
                assert!(solver.action_values_for_node(id).is_none());
                continue;
            }
            let values = solver.action_values_for_node(id).unwrap();
            assert_eq!(values.len(), node.action_next.len() * n);
            for (a, &child) in node.action_next.iter().enumerate() {
                let c = &solver.nodes[child];
                if c.is_terminal && c.terminal_reason == 0 {
                    folds += 1;
                    let paid = if node.player == 0 { node.invest0 } else { node.invest1 };
                    for v in &values[a * n..(a + 1) * n] {
                        assert!(v.is_nan() || (v + paid).abs() < 1e-9, "fold {v}, paid {paid}");
                    }
                }
            }
        }
        assert!(folds > 0);
    }

    use std::sync::atomic::AtomicU64;

    /// Oracle whose output depends on its input and which counts calls.
    struct CountingOracle {
        calls: AtomicU64,
        ood: Option<f32>,
        poison: bool,
    }
    impl CountingOracle {
        fn new() -> Self {
            Self { calls: AtomicU64::new(0), ood: None, poison: false }
        }
    }
    impl TurnCfvLeafOracle for CountingOracle {
        fn eval_turn_batch(&self, f: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
            self.calls.fetch_add(1, Ordering::Relaxed);
            let mut out = vec![0.5f32; batch_size * TURN_CFV_OUTPUT_DIM];
            for b in 0..batch_size {
                let bump = 0.1 * f[b * TURN_CFV_INPUT_DIM] * 100.0;
                for v in &mut out[b * TURN_CFV_OUTPUT_DIM..(b + 1) * TURN_CFV_OUTPUT_DIM] {
                    *v += bump.min(0.2);
                }
            }
            if self.poison {
                out[3] = f32::NAN;
            }
            Ok(out)
        }
        fn eval_turn_batch_scored(&self, f: &[f32], batch_size: usize) -> Result<OracleOutput, String> {
            let cfvs = self.eval_turn_batch(f, batch_size)?;
            Ok(OracleOutput { cfvs, ood: self.ood.map(|v| vec![v; batch_size]) })
        }
    }

    fn small_solver(rake_pct: f64) -> (FlopNeuralSolverCore, usize) {
        let board = [48u8, 28u8, 8u8];
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 40..52u8 {
            if board.contains(&c0) { continue; }
            for c1 in (c0 + 1)..52u8 {
                if board.contains(&c1) { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true);
        (FlopNeuralSolverCore::new(board, 10.0, 50.0, rake_pct, 0.0, fc0, fc1, prior.clone(), prior, nodes), n)
    }

    #[test]
    fn leaf_cache_cuts_oracle_calls_and_keeps_strategy_close() {
        let (mut exact, n) = small_solver(0.0);
        exact.set_leaf_refresh_tolerance(0.0);
        let o_exact = CountingOracle::new();
        exact.step_iterations(30, &o_exact).unwrap();
        let exact_calls = o_exact.calls.load(Ordering::Relaxed);
        assert_eq!(exact_calls, exact.stats.oracle_calls);
        assert_eq!(exact.stats.cache_hits + exact.stats.oracle_calls > 0, true);

        let (mut cached, _) = small_solver(0.0);
        let o_cached = CountingOracle::new();
        cached.step_iterations(30, &o_cached).unwrap();
        let cached_calls = o_cached.calls.load(Ordering::Relaxed);
        assert!(cached_calls < exact_calls, "cached {cached_calls} should be below exact {exact_calls}");
        assert!(cached.stats.cache_hits > 0);

        let a = exact.avg_strategy_for_node(0);
        let b = cached.avg_strategy_for_node(0);
        let mut max_diff = 0.0f64;
        for i in 0..a.len() {
            max_diff = max_diff.max((a[i] - b[i]).abs());
        }
        assert!(max_diff < 0.05, "strategy drifted by {max_diff}");
        assert_eq!(a.len(), exact.nodes[0].action_next.len() * n);
    }

    #[test]
    fn raked_solve_fails_closed() {
        let (mut s, _) = small_solver(0.05);
        let err = s.step_iterations(1, &CountingOracle::new()).unwrap_err();
        assert!(err.contains("rake-free"), "{err}");
        assert_eq!(s.iteration(), 0);
    }

    #[test]
    fn raked_solve_runs_and_feeds_rake_when_the_model_supports_it() {
        struct RakeCheck;
        impl TurnCfvLeafOracle for RakeCheck {
            fn eval_turn_batch(&self, f: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
                let off = 2 * NUM_COMBOS_1326 + 52;
                if (f[off + 3] - 0.05).abs() > 1e-6 {
                    return Err(format!("rake scalar not fed: {}", f[off + 3]));
                }
                Ok(vec![0.48f32; batch_size * TURN_CFV_OUTPUT_DIM])
            }
        }
        let (mut s, _) = small_solver(0.05);
        s.set_rake_supported(true);
        s.step_iterations(2, &RakeCheck).unwrap();
        assert_eq!(s.iteration(), 2);
    }

    #[test]
    fn cancel_stops_before_next_iteration() {
        let (mut s, _) = small_solver(0.0);
        let flag = AtomicBool::new(true);
        let done = s.step_iterations_cancellable(10, &CountingOracle::new(), &flag).unwrap();
        assert_eq!(done, 0);
        assert_eq!(s.iteration(), 0);
    }

    #[test]
    fn non_finite_oracle_output_is_rejected() {
        let (mut s, _) = small_solver(0.0);
        let mut o = CountingOracle::new();
        o.poison = true;
        let err = s.step_iterations(1, &o).unwrap_err();
        assert!(err.contains("non-finite"), "{err}");
    }

    #[test]
    fn ood_scores_and_trained_box_are_counted() {
        let (mut s, _) = small_solver(0.0);
        s.set_ood_threshold(Some(5.0));
        s.set_trained_box(Some(TrainedBox { pot_min: 4.0, pot_max: 15.0, spr_min: 0.35, spr_max: 1.0 }));
        let mut o = CountingOracle::new();
        o.ood = Some(9.0);
        s.step_iterations(2, &o).unwrap();
        assert!(s.stats.max_ood >= 9.0);
        assert!(s.stats.ood_rows_over_threshold > 0);
        assert!(s.stats.out_of_box_refreshes > 0);
    }

    #[test]
    fn sub_min_spr_non_allin_leaf_hits_oracle_and_increments_out_of_box() {
        // Non-all-in leaf with rem_stack > 0.05 but SPR < trained_box.spr_min must still route
        // through `refresh_leaf` so `out_of_box_refreshes` is incremented honestly (not hidden
        // behind `eval_all_in_leaf`).
        let board = [48u8, 28u8, 8u8];
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 44..52u8 {
            if board.contains(&c0) { continue; }
            for c1 in (c0 + 1)..52u8 {
                if board.contains(&c1) { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        // pot = 100, eff_stack = 20 => check-check leaf has rem_stack = 20 > 0.05, SPR = 0.20 < spr_min (0.35)
        let nodes = build_street_tree(100.0, 20.0, &[0.66], &[1.0], 1, true);
        let mut s = FlopNeuralSolverCore::new(
            board, 100.0, 20.0, 0.0, 0.0, fc0, fc1, prior.clone(), prior, nodes,
        );
        s.set_trained_box(Some(TrainedBox { pot_min: 4.0, pot_max: 200.0, spr_min: 0.35, spr_max: 10.0 }));
        let o = CountingOracle::new();
        s.step_iterations(1, &o).unwrap();
        assert!(o.calls.load(Ordering::Relaxed) > 0, "sub-min-SPR non-all-in leaf must call oracle");
        assert!(s.stats.out_of_box_refreshes > 0, "sub-min-SPR non-all-in leaf must record out_of_box_refreshes");
    }

    #[test]
    fn suit_isomorphic_turn_collapse_reduces_rows_on_twotone_and_monotone() {
        // Two-tone flop: Js Ts 7d (ranks 9, 8, 5; suits 3, 3, 1 -> suits 0 and 2 are symmetric)
        let tt_board = [9 * 4 + 3, 8 * 4 + 3, 5 * 4 + 1];
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 40..52u8 {
            if tt_board.contains(&c0) { continue; }
            for c1 in (c0 + 1)..52u8 {
                if tt_board.contains(&c1) { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true);
        let tt_solver = FlopNeuralSolverCore::new(
            tt_board, 10.0, 50.0, 0.0, 0.0, fc0.clone(), fc1.clone(), prior.clone(), prior.clone(), nodes.clone(),
        );
        assert_eq!(tt_solver.unique_turn_count(), 36);

        // Monotone flop: Qh 8h 3h (ranks 10, 6, 1; suit 2 -> suits 0, 1, 3 are all symmetric)
        let mono_board = [10 * 4 + 2, 6 * 4 + 2, 1 * 4 + 2];
        let mut m0 = Vec::new();
        let mut m1 = Vec::new();
        for c0 in 44..52u8 {
            if mono_board.contains(&c0) { continue; }
            for c1 in (c0 + 1)..52u8 {
                if mono_board.contains(&c1) { continue; }
                m0.push(c0);
                m1.push(c1);
            }
        }
        let mn = m0.len();
        let mprior = vec![1.0 / (mn as f64); mn];
        let mono_solver = FlopNeuralSolverCore::new(
            mono_board, 10.0, 50.0, 0.0, 0.0, m0, m1, mprior.clone(), mprior, nodes.clone(),
        );
        assert_eq!(mono_solver.unique_turn_count(), 23);

        // Asymmetric prior on two-tone flop must NOT collapse (stays 49)
        let mut asym = prior.clone();
        asym[0] *= 2.0;
        let asym_solver = FlopNeuralSolverCore::new(
            tt_board, 10.0, 50.0, 0.0, 0.0, fc0, fc1, asym, prior, nodes,
        );
        assert_eq!(asym_solver.unique_turn_count(), 49);

        // Paired rainbow flop: Ks Kh 7d -> 37 unique turns (s/h swap)
        let pr_board = [11 * 4 + 3, 11 * 4 + 2, 5 * 4 + 1];
        let mut p0 = Vec::new();
        let mut p1 = Vec::new();
        for c0 in 40..52u8 {
            if pr_board.contains(&c0) { continue; }
            for c1 in (c0 + 1)..52u8 {
                if pr_board.contains(&c1) { continue; }
                p0.push(c0);
                p1.push(c1);
            }
        }
        let pn = p0.len();
        let pprior = vec![1.0 / (pn as f64); pn];
        let pr_solver = FlopNeuralSolverCore::new(
            pr_board,
            10.0,
            50.0,
            0.0,
            0.0,
            p0,
            p1,
            pprior.clone(),
            pprior,
            build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true),
        );
        assert_eq!(pr_solver.unique_turn_count(), 37);
    }

    #[test]
    fn canonical_suit_perm_matches_python_rule_examples() {
        // 2c(0), 9h(30), Kh(46), Ad(49): hearts(2) has 2 cards -> new suit 0;
        // diamonds(1) has Ad -> new suit 1; clubs(0) has 2c -> new suit 2; spades(3) empty -> new suit 3.
        let (perm, canon) = canonical_suit_perm([0, 30, 46, 49]);
        assert_eq!(perm[2], 0, "hearts must map to suit 0");
        assert_eq!(perm[1], 1, "diamonds (Ad) must map to suit 1");
        assert_eq!(perm[0], 2, "clubs (2c) must map to suit 2");
        assert_eq!(perm[3], 3, "spades (empty) must map to suit 3");
        // Canonical board: 2h(2), 9c(28), Kc(44), Ad(49)
        assert_eq!(canon, [2, 28, 44, 49]);

        // Rainbow (1,1,1,1): As(51), Kd(45), Qh(42), 2c(0) -> s=0, d=1, h=2, c=3
        let (rperm, _) = canonical_suit_perm([51, 45, 42, 0]);
        assert_eq!(rperm[3], 0);
        assert_eq!(rperm[1], 1);
        assert_eq!(rperm[2], 2);
        assert_eq!(rperm[0], 3);
    }

    #[test]
    fn neural_turn_leaf_matches_fold_chance_weight_exactly() {
        // Constant 0.5 oracle at commit=0, pot=10 must yield exact 5.0 * valid_opp (45/45 = 1.0, NOT 45/49).
        let (mut s, n) = small_solver(0.0);
        let oop = s.oop_prior.clone();
        let ip = s.ip_prior.clone();
        // Find a non-all-in showdown terminal node (commit=0: check-check leaf)
        let cc_node = s
            .nodes
            .iter()
            .position(|nd| nd.is_terminal && nd.terminal_reason == 1 && nd.invest0 == 0.0)
            .expect("check-check leaf");
        s.refresh_leaves(0, &oop, &ip, &UniformZeroSumOracle).unwrap();
        let answer = s.leaf_cache[cc_node].as_ref().expect("answer kept");
        let mut out = vec![0.0; n];
        s.price_leaf(&answer.worth[0], &ip, &mut out);
        for i in 0..n {
            let mut valid_opp = 0.0;
            for j in 0..n {
                if s.flop_card0[i] != s.flop_card0[j]
                    && s.flop_card0[i] != s.flop_card1[j]
                    && s.flop_card1[i] != s.flop_card0[j]
                    && s.flop_card1[i] != s.flop_card1[j]
                {
                    valid_opp += ip[j];
                }
            }
            let expected = 5.0 * valid_opp;
            assert!(
                (out[i] - expected).abs() < 1e-11,
                "combo {i}: got {}, expected {expected}",
                out[i]
            );
        }
    }

    #[test]
    fn exact_allin_matrix_is_symmetric_and_unbiased_for_flush_draws() {
        // Two-tone flop: Ks(47), 9s(31), 3d(5).
        // 7s6s (23, 19) vs AhAc (50, 48): exact 990-runout equity = 389/990 = 39.29% (flush + backdoor two-pair/trips/straight).
        let board = [47u8, 31u8, 5u8];
        let fc0 = vec![19u8, 48u8];
        let fc1 = vec![23u8, 50u8];
        let prior = vec![0.5, 0.5];
        let nodes = build_street_tree(10.0, 20.0, &[0.66], &[1.0], 1, true);
        let mut s = FlopNeuralSolverCore::new(
            board, 10.0, 20.0, 0.0, 0.0, fc0, fc1, prior.clone(), prior.clone(), nodes,
        );
        s.ensure_allin_eq_matrix();
        let eq = s.allin_eq_matrix.as_ref().unwrap();
        let fd_eq = eq[0 * 2 + 1];
        let aa_eq = eq[1 * 2 + 0];
        assert!((fd_eq + aa_eq - 1.0).abs() < 1e-6, "zero-sum failed: {fd_eq} + {aa_eq}");
        assert!(
            (fd_eq - 0.3929).abs() < 0.002,
            "flush draw all-in equity {fd_eq} should be exact ~0.3929"
        );

        // Suit-rotation invariance check: Kh 9h 2c with 7h 6h vs As Ad must have IDENTICAL equity!
        let board_h = [46u8, 30u8, 4u8];
        let mut sh = FlopNeuralSolverCore::new(
            board_h,
            10.0,
            20.0,
            0.0,
            0.0,
            vec![18u8, 49u8],
            vec![22u8, 51u8],
            prior.clone(),
            prior,
            build_street_tree(10.0, 20.0, &[0.66], &[1.0], 1, true),
        );
        sh.ensure_allin_eq_matrix();
        let fd_eq_h = sh.allin_eq_matrix.as_ref().unwrap()[0 * 2 + 1];
        assert!(
            (fd_eq - fd_eq_h).abs() < 1e-6,
            "all-in equity must be suit-invariant: spades={fd_eq}, hearts={fd_eq_h}"
        );
    }

    #[test]
    fn a_network_that_is_not_quite_even_between_suits_does_not_cost_the_shortcut() {
        /// Values that depend on the hand's place in the input, as a trained network's rounding does.
        struct Uneven;
        impl TurnCfvLeafOracle for Uneven {
            fn eval_turn_batch(&self, f: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
                Ok((0..batch_size * TURN_CFV_OUTPUT_DIM)
                    .map(|i| 0.5 + 0.01 * ((i % 97) as f32 / 97.0) + 0.1 * f[(i / TURN_CFV_OUTPUT_DIM) * TURN_CFV_INPUT_DIM + i % 1326])
                    .collect())
            }
        }
        let board = [9 * 4 + 3, 8 * 4 + 3, 5 * 4 + 1];
        let (mut c0, mut c1) = (Vec::new(), Vec::new());
        for a in (40..52u8).filter(|a| !board.contains(a)) {
            for b in (a + 1..52u8).filter(|b| !board.contains(b)) {
                c0.push(a);
                c1.push(b);
            }
        }
        let prior = vec![1.0 / c0.len() as f64; c0.len()];
        let nodes = build_street_tree(10.0, 50.0, &[0.66], &[1.0], 1, true);
        let mut core = FlopNeuralSolverCore::new(board, 10.0, 50.0, 0.0, 0.0, c0.clone(), c1.clone(), prior.clone(), prior, nodes);
        core.step_iterations(30, &Uneven).unwrap();
        assert_eq!(core.stats.symmetry_fallbacks, 0);
        assert_eq!(core.unique_turn_count(), 36);
        // Clubs and hearts are the same suit here: king and queen of either must play alike.
        let mix = core.avg_strategy_for_node(0);
        let at = |a: u8, b: u8| (0..c0.len()).find(|&i| c0[i] == a && c1[i] == b).unwrap();
        assert_eq!(mix[at(40, 44)], mix[at(42, 46)]);
    }

    #[test]
    fn collapsed_solve_matches_uncollapsed_numerically() {
        // Two-tone flop with all-in leaf AND neural leaves: collapsed (36) must match uncollapsed (49) to < 1e-12
        // on a suit-equivariant oracle (UniformZeroSumOracle) now that F3 all-in leaf is exact & symmetric.
        let tt_board = [9 * 4 + 3, 8 * 4 + 3, 5 * 4 + 1];
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 40..52u8 {
            if tt_board.contains(&c0) { continue; }
            for c1 in (c0 + 1)..52u8 {
                if tt_board.contains(&c1) { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 25.0, &[0.66], &[1.0], 1, true);

        let mut collapsed = FlopNeuralSolverCore::new(
            tt_board, 10.0, 25.0, 0.0, 0.0, fc0.clone(), fc1.clone(), prior.clone(), prior.clone(), nodes.clone(),
        );
        let mut uncollapsed = FlopNeuralSolverCore::new(
            tt_board, 10.0, 25.0, 0.0, 0.0, fc0, fc1, prior.clone(), prior, nodes,
        );
        uncollapsed.disable_turn_collapse();
        assert_eq!(collapsed.unique_turn_count(), 36);
        assert_eq!(uncollapsed.unique_turn_count(), 49);

        collapsed.step_iterations(15, &UniformZeroSumOracle).unwrap();
        uncollapsed.step_iterations(15, &UniformZeroSumOracle).unwrap();
        assert_eq!(collapsed.stats.symmetry_fallbacks, 0);

        let a = collapsed.avg_strategy_for_node(0);
        let b = uncollapsed.avg_strategy_for_node(0);
        let mut max_diff = 0.0f64;
        for i in 0..a.len() {
            max_diff = max_diff.max((a[i] - b[i]).abs());
        }
        assert!(max_diff < 1e-12, "collapsed vs uncollapsed drifted by {max_diff}");
    }

    #[test]
    fn leaf_batches_answered_out_of_order_give_the_same_solve() {
        // An oracle may work on a pass's leaves side by side, finishing in any order, as long as
        // the answers come back in the order asked.
        struct Backwards(CountingOracle);
        impl TurnCfvLeafOracle for Backwards {
            fn eval_turn_batch(&self, f: &[f32], batch_size: usize) -> Result<Vec<f32>, String> {
                self.0.eval_turn_batch(f, batch_size)
            }
            fn eval_turn_batches_scored(&self, batches: &[Vec<f32>], rows: usize) -> Result<Vec<OracleOutput>, String> {
                let mut out: Vec<OracleOutput> = batches
                    .iter()
                    .rev()
                    .map(|b| self.eval_turn_batch_scored(b, rows))
                    .collect::<Result<_, _>>()?;
                out.reverse();
                Ok(out)
            }
        }
        let board = [48u8, 28u8, 8u8];
        let mut fc0 = Vec::new();
        let mut fc1 = Vec::new();
        for c0 in 36..52u8 {
            for c1 in (c0 + 1)..52u8 {
                if board.contains(&c0) || board.contains(&c1) { continue; }
                fc0.push(c0);
                fc1.push(c1);
            }
        }
        let n = fc0.len();
        let prior = vec![1.0 / (n as f64); n];
        let nodes = build_street_tree(10.0, 50.0, &[0.33, 0.75], &[1.0], 1, true);
        let solve = |oracle: &dyn TurnCfvLeafOracle| {
            let mut solver = FlopNeuralSolverCore::new(
                board, 10.0, 50.0, 0.0, 0.0, fc0.clone(), fc1.clone(), prior.clone(), prior.clone(), nodes.clone(),
            );
            solver.set_leaf_refresh_tolerance(0.0);
            solver.step_iterations(8, oracle).unwrap();
            (solver.avg_strategy_for_node(0), solver.stats.oracle_calls, solver.stats.cache_hits)
        };
        let in_order = solve(&CountingOracle::new());
        let backwards = solve(&Backwards(CountingOracle::new()));
        assert_eq!(in_order, backwards);
        assert_eq!(in_order.2, 0, "a leaf asked for in this pass is not a cache hit");
    }
}
