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

/// Finds the lexicographically smallest suit-permuted 4-card board (matching `train_turn_mlp.py`).
fn canonical_suit_perm(board: [u8; 4]) -> ([u8; 4], [u8; 4]) {
    let mut best_board = [255u8; 4];
    let mut best_perm = S4_PERMS[0];
    for perm in S4_PERMS {
        let mut pb = [
            permute_card(board[0], &perm),
            permute_card(board[1], &perm),
            permute_card(board[2], &perm),
            permute_card(board[3], &perm),
        ];
        pb.sort_unstable();
        if pb < best_board {
            best_board = pb;
            best_perm = perm;
        }
    }
    (best_perm, best_board)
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
}

/// Result of one batched oracle call.
pub struct OracleOutput {
    /// `[batch, 2652]` pot-normalized CFVs.
    pub cfvs: Vec<f32>,
    /// Optional `[batch]` out-of-distribution scores (higher = further from training data).
    pub ood: Option<Vec<f32>>,
}

/// Axis-aligned box of leaf conditions the oracle was trained on. Leaves outside it are counted.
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
}

struct LeafCacheEntry {
    oop_snap: Vec<f64>,
    ip_snap: Vec<f64>,
    /// `[n_turns, 2652]` raw oracle output.
    preds: Vec<f32>,
}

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

struct TurnCardCache {
    canon_board: [u8; 4],
    paired: f32,
    max_suit_frac: f32,
    /// Index into `FlopNeuralSolverCore::unique_turn_indices` (symmetry orbit representative).
    rep_idx: usize,
    /// Indices into `flop_card0`/`flop_card1` that are not blocked by `turn_card`.
    live_flop_indices: Vec<usize>,
    /// Corresponding canonical 1326 combo index in the orbit representative's canonical frame.
    live_canon_1326: Vec<usize>,
    live_c0: Vec<u8>,
    live_c1: Vec<u8>,
    /// Precomputed 7-card showdown entries `(flop_idx, c0, c1)` sorted ascending by hand strength.
    allin_entries: Vec<(usize, u8, u8)>,
    /// Exclusive end indices of equal-rank tie buckets inside `allin_entries`.
    allin_bucket_ends: Vec<usize>,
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
    regrets: Vec<Vec<f64>>,
    cum_strat: Vec<Vec<f64>>,
    sigma: Vec<Vec<f64>>,
    iteration: u32,
    batch_buf: Vec<f32>,
    leaf_cache: Vec<Option<LeafCacheEntry>>,
    leaf_tol: f64,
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

            let mut rank_counts = [0u8; 13];
            let mut suit_counts = [0u8; 4];
            for &c in &canon_board {
                rank_counts[(c / 4) as usize] += 1;
                suit_counts[(c % 4) as usize] += 1;
            }
            let paired = if rank_counts.iter().any(|&cnt| cnt >= 2) { 1.0f32 } else { 0.0f32 };
            let max_suit_frac = (*suit_counts.iter().max().unwrap_or(&1) as f32) / 4.0f32;

            let mut live_flop_indices = Vec::with_capacity(r_flop);
            let mut live_canon_1326 = Vec::with_capacity(r_flop);
            let mut live_c0 = Vec::with_capacity(r_flop);
            let mut live_c1 = Vec::with_capacity(r_flop);

            for i in 0..r_flop {
                let c0 = flop_card0[i];
                let c1 = flop_card1[i];
                if c0 == turn_card || c1 == turn_card {
                    continue;
                }
                let pc0 = permute_card(c0, &perm);
                let pc1 = permute_card(c1, &perm);
                live_flop_indices.push(i);
                live_canon_1326.push(combo_idx_1326(pc0, pc1));
                live_c0.push(c0);
                live_c1.push(c1);
            }

            // Precompute deterministic all-in showdown rank buckets once so `eval_all_in_leaf`
            // never re-evaluates 7-card hands or re-sorts inside the DCFR loop.
            let mut river_card = ((turn_card as usize + b_idx * 7 + 13) % 52) as u8;
            while river_card == turn_card
                || river_card == board[0]
                || river_card == board[1]
                || river_card == board[2]
            {
                river_card = (river_card + 1) % 52;
            }
            let mut scored: Vec<(u64, usize, u8, u8)> = Vec::with_capacity(live_flop_indices.len());
            for (k, &fi) in live_flop_indices.iter().enumerate() {
                let c0 = live_c0[k];
                let c1 = live_c1[k];
                if c0 == river_card || c1 == river_card {
                    continue;
                }
                let sc = evaluate_seven_codes([
                    c0, c1, board[0], board[1], board[2], turn_card, river_card,
                ]);
                scored.push((sc, fi, c0, c1));
            }
            scored.sort_unstable_by_key(|e| e.0);
            let mut allin_entries = Vec::with_capacity(scored.len());
            let mut allin_bucket_ends = Vec::new();
            let mut cur = 0;
            while cur < scored.len() {
                let mut end = cur + 1;
                while end < scored.len() && scored[end].0 == scored[cur].0 {
                    end += 1;
                }
                for &(_, fi, c0, c1) in &scored[cur..end] {
                    allin_entries.push((fi, c0, c1));
                }
                allin_bucket_ends.push(end);
                cur = end;
            }

            turn_caches.push(TurnCardCache {
                canon_board,
                paired,
                max_suit_frac,
                rep_idx,
                live_flop_indices,
                live_canon_1326,
                live_c0,
                live_c1,
                allin_entries,
                allin_bucket_ends,
            });
        }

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

        let batch_buf = vec![0.0f32; unique_turn_indices.len() * TURN_CFV_INPUT_DIM];
        let leaf_cache: Vec<Option<LeafCacheEntry>> = (0..nodes.len()).map(|_| None).collect();

        Self {
            pot_bb,
            eff_stack_bb,
            rake_pct,
            rake_cap_bb,
            alpha: 1.5,
            beta: 0.0,
            gamma: 2.0,
            board,
            flop_card0,
            flop_card1,
            r_flop,
            oop_prior,
            ip_prior,
            nodes,
            turn_caches,
            unique_turn_indices,
            regrets,
            cum_strat,
            sigma,
            iteration: 0,
            batch_buf,
            leaf_cache,
            leaf_tol: 0.0,
            trained_box: None,
            ood_threshold: None,
            rake_supported: false,
            stats: FlopNeuralStats::default(),
        }
    }

    /// Relative L1 reach change below which a cached leaf evaluation is reused instead of calling
    /// the oracle again. `0.0` (default) reuses only on bit-identical inputs, so results match the
    /// uncached solver exactly. Raise it only after validating exploitability against exact solves.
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

    /// Evaluates a non-all-in flop showdown leaf by batching all 49 turn cards into one
    /// Builds the `[n_turns, 2711]` features for one leaf and calls the oracle once.
    fn refresh_leaf(
        &mut self,
        node_id: usize,
        oop_reach: &[f64],
        ip_reach: &[f64],
        oracle: &dyn TurnCfvLeafOracle,
    ) -> Result<(), String> {
        let commit = self.nodes[node_id].invest0;
        let pot_at_turn = self.pot_bb + commit * 2.0;
        let rem_stack = (self.eff_stack_bb - commit).max(0.0);
        let spr = rem_stack / pot_at_turn.max(1e-6);
        if let Some(bx) = self.trained_box {
            if pot_at_turn < bx.pot_min || pot_at_turn > bx.pot_max || spr < bx.spr_min || spr > bx.spr_max {
                self.stats.out_of_box_refreshes += 1;
            }
        }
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
        let n_unique = self.unique_turn_indices.len();
        self.batch_buf.fill(0.0);

        for (u_idx, &tc_idx) in self.unique_turn_indices.iter().enumerate() {
            let tc = &self.turn_caches[tc_idx];
            let row = &mut self.batch_buf[u_idx * TURN_CFV_INPUT_DIM..(u_idx + 1) * TURN_CFV_INPUT_DIM];
            let mut oop_sum = 0.0f64;
            let mut ip_sum = 0.0f64;
            for &fi in &tc.live_flop_indices {
                oop_sum += oop_reach[fi];
                ip_sum += ip_reach[fi];
            }
            let inv_oop = if oop_sum > 1e-12 { 1.0 / oop_sum } else { 0.0 };
            let inv_ip = if ip_sum > 1e-12 { 1.0 / ip_sum } else { 0.0 };

            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let c_idx = tc.live_canon_1326[k];
                row[c_idx] = (oop_reach[fi] * inv_oop) as f32;
                row[NUM_COMBOS_1326 + c_idx] = (ip_reach[fi] * inv_ip) as f32;
            }
            let board_off = 2 * NUM_COMBOS_1326;
            for &bc in &tc.canon_board {
                row[board_off + bc as usize] = 1.0;
            }
            let sc_off = board_off + 52;
            row[sc_off] = s0;
            row[sc_off + 1] = s1;
            row[sc_off + 2] = s2;
            row[sc_off + 3] = s3;
            row[sc_off + 4] = s4;
            row[sc_off + 5] = tc.paired;
            row[sc_off + 6] = tc.max_suit_frac;
        }

        let out = oracle.eval_turn_batch_scored(&self.batch_buf, n_unique)?;
        if out.cfvs.len() < n_unique * TURN_CFV_OUTPUT_DIM {
            return Err(format!(
                "Turn oracle returned {} floats, expected {}",
                out.cfvs.len(),
                n_unique * TURN_CFV_OUTPUT_DIM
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
        self.leaf_cache[node_id] = Some(LeafCacheEntry {
            oop_snap: oop_reach.to_vec(),
            ip_snap: ip_reach.to_vec(),
            preds: out.cfvs,
        });
        Ok(())
    }

    /// Values one neural turn leaf for `traverser`. The oracle is called at most once per leaf
    /// and reach state: its output covers both players, so both traversers share it, and with a
    /// positive tolerance a leaf is re-evaluated only when its reaches moved enough.
    fn eval_neural_turn_leaf(
        &mut self,
        node_id: usize,
        traverser: u8,
        oop_reach: &[f64],
        ip_reach: &[f64],
        oracle: &dyn TurnCfvLeafOracle,
        out_cfv: &mut [f64],
    ) -> Result<(), String> {
        let reuse = match &self.leaf_cache[node_id] {
            Some(e) => {
                rel_l1(oop_reach, &e.oop_snap) <= self.leaf_tol && rel_l1(ip_reach, &e.ip_snap) <= self.leaf_tol
            }
            None => false,
        };
        if reuse {
            self.stats.cache_hits += 1;
        } else {
            self.refresh_leaf(node_id, oop_reach, ip_reach, oracle)?;
        }

        let commit = self.nodes[node_id].invest0;
        let pot_at_turn = self.pot_bb + commit * 2.0;
        let preds = match &self.leaf_cache[node_id] {
            Some(e) => &e.preds,
            None => return Err("leaf cache missing after refresh".to_string()),
        };

        out_cfv.fill(0.0);
        let inv_n_turns = 1.0 / (self.turn_caches.len() as f64);
        let opp_reach_slice = if traverser == 0 { ip_reach } else { oop_reach };
        let out_offset = if traverser == 0 { 0 } else { NUM_COMBOS_1326 };

        for tc in &self.turn_caches {
            let pred_row = &preds[tc.rep_idx * TURN_CFV_OUTPUT_DIM + out_offset
                ..tc.rep_idx * TURN_CFV_OUTPUT_DIM + out_offset + NUM_COMBOS_1326];

            // Compute exact valid opponent reach per live combo on this turn card
            let mut card_sum = [0.0f64; 52];
            let mut total_x = 0.0f64;
            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let x = opp_reach_slice[fi];
                if x <= 0.0 {
                    continue;
                }
                total_x += x;
                card_sum[tc.live_c0[k] as usize] += x;
                card_sum[tc.live_c1[k] as usize] += x;
            }
            if total_x <= 1e-12 {
                continue;
            }

            for (k, &fi) in tc.live_flop_indices.iter().enumerate() {
                let valid_opp = total_x
                    - card_sum[tc.live_c0[k] as usize]
                    - card_sum[tc.live_c1[k] as usize]
                    + opp_reach_slice[fi];
                if valid_opp <= 0.0 {
                    continue;
                }
                // `pred_val` is EV in units of `pot_at_turn` starting from Turn; subtract flop `commit`
                // so leaf payoffs sit in the same root-relative bb frame as fold leaves.
                let pred_ev_bb = (pred_row[tc.live_canon_1326[k]] as f64) * pot_at_turn - commit;
                out_cfv[fi] += pred_ev_bb * valid_opp * inv_n_turns;
            }
        }
        Ok(())
    }

    /// Fast deterministic all-in showdown over all 49 turn cards (with deterministic paired river).
    fn eval_all_in_leaf(
        &self,
        node: &RiverNodeFlat,
        opp_reach: &[f64],
        out_cfv: &mut [f64],
    ) {
        let commit = node.invest0;
        let total_pot = self.pot_bb + commit * 2.0;
        let rake_bb = self.compute_rake(total_pot, true);
        let win_payoff = self.pot_bb + commit - rake_bb;
        let tie_payoff = (self.pot_bb - rake_bb) * 0.5;
        let lose_payoff = -commit;

        out_cfv.fill(0.0);
        let inv_n = 1.0 / (self.turn_caches.len() as f64);

        for tc in &self.turn_caches {
            let entries = &tc.allin_entries;
            let mut card_sum = [0.0f64; 52];
            let mut total_x = 0.0f64;
            for &(fi, c0, c1) in entries {
                let x = opp_reach[fi];
                if x <= 0.0 {
                    continue;
                }
                total_x += x;
                card_sum[c0 as usize] += x;
                card_sum[c1 as usize] += x;
            }

            let mut lower_card = [0.0f64; 52];
            let mut lower_total = 0.0f64;
            let mut cur = 0;
            for &end in &tc.allin_bucket_ends {
                let mut bucket_card = [0.0f64; 52];
                let mut bucket_total = 0.0f64;
                for &(fi, c0, c1) in &entries[cur..end] {
                    let x = opp_reach[fi];
                    if x <= 0.0 {
                        continue;
                    }
                    bucket_total += x;
                    bucket_card[c0 as usize] += x;
                    bucket_card[c1 as usize] += x;
                }
                for &(fi, c0, c1) in &entries[cur..end] {
                    let valid_opp = total_x - card_sum[c0 as usize] - card_sum[c1 as usize] + opp_reach[fi];
                    let win_r = lower_total - lower_card[c0 as usize] - lower_card[c1 as usize];
                    let tie_r = bucket_total - bucket_card[c0 as usize] - bucket_card[c1 as usize] + opp_reach[fi];
                    let lose_r = valid_opp - win_r - tie_r;
                    out_cfv[fi] += (win_r * win_payoff + tie_r * tie_payoff + lose_r * lose_payoff) * inv_n;
                }
                if bucket_total > 0.0 {
                    lower_total += bucket_total;
                    for c in 0..52 {
                        lower_card[c] += bucket_card[c];
                    }
                }
                cur = end;
            }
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
        oracle: &dyn TurnCfvLeafOracle,
        out_cfv: &mut [f64],
    ) -> Result<(), String> {
        let node = self.nodes[node_id].clone();
        if node.is_terminal {
            if node.terminal_reason == 0 {
                let opp = if traverser == 0 { ip_reach } else { oop_reach };
                self.eval_fold_terminal(&node, traverser, opp, out_cfv);
                return Ok(());
            }
            let rem_stack = (self.eff_stack_bb - node.invest0).max(0.0);
            if rem_stack <= 0.05 {
                let opp = if traverser == 0 { ip_reach } else { oop_reach };
                self.eval_all_in_leaf(&node, opp, out_cfv);
                return Ok(());
            }
            return self.eval_neural_turn_leaf(node_id, traverser, oop_reach, ip_reach, oracle, out_cfv);
        }

        let r = self.r_flop;
        let na = node.action_next.len();
        {
            let reg = &self.regrets[node_id];
            let sig = &mut self.sigma[node_id];
            let uniform = 1.0 / (na as f64);
            for i in 0..r {
                let mut pos_sum = 0.0;
                for a in 0..na {
                    let v = reg[a * r + i];
                    if v > 0.0 {
                        pos_sum += v;
                    }
                }
                if pos_sum <= 0.0 {
                    for a in 0..na {
                        sig[a * r + i] = uniform;
                    }
                } else {
                    let inv = 1.0 / pos_sum;
                    for a in 0..na {
                        let v = reg[a * r + i];
                        sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 };
                    }
                }
            }
        }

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
                    self.cum_strat[node_id][base + i] += strat_weight * ow;
                }
                let child_id = node.action_next[a];
                if traverser == 0 {
                    self.traverse(child_id, traverser, &next_own, ip_reach, pos_disc, neg_disc, strat_weight, oracle, &mut action_cfvs[a])?;
                } else {
                    self.traverse(child_id, traverser, oop_reach, &next_own, pos_disc, neg_disc, strat_weight, oracle, &mut action_cfvs[a])?;
                }
                for i in 0..r {
                    out_cfv[i] += sig_copy[base + i] * action_cfvs[a][i];
                }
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
                    self.traverse(child_id, traverser, oop_reach, &next_opp, pos_disc, neg_disc, strat_weight, oracle, &mut child_cfv)?;
                } else {
                    self.traverse(child_id, traverser, &next_opp, ip_reach, pos_disc, neg_disc, strat_weight, oracle, &mut child_cfv)?;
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
            let pos_disc = {
                let ta = t.powf(self.alpha);
                ta / (ta + 1.0)
            };
            let neg_disc = {
                let tb = t.powf(self.beta);
                tb / (tb + 1.0)
            };
            let strat_w = (t / (t + 1.0)).powf(self.gamma);
            self.traverse(0, 0, &oop_p, &ip_p, pos_disc, neg_disc, strat_w, oracle, &mut cfv)?;
            self.traverse(0, 1, &oop_p, &ip_p, pos_disc, neg_disc, strat_w, oracle, &mut cfv)?;
            done += 1;
        }
        Ok(done)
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
        let o_exact = CountingOracle::new();
        exact.step_iterations(30, &o_exact).unwrap();
        let exact_calls = o_exact.calls.load(Ordering::Relaxed);
        assert_eq!(exact_calls, exact.stats.oracle_calls);
        assert_eq!(exact.stats.cache_hits + exact.stats.oracle_calls > 0, true);

        let (mut cached, _) = small_solver(0.0);
        cached.set_leaf_refresh_tolerance(0.05);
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
    fn zero_tolerance_matches_uncached_exactly() {
        let (mut a, _) = small_solver(0.0);
        let (mut b, _) = small_solver(0.0);
        b.set_leaf_refresh_tolerance(0.0);
        a.step_iterations(8, &CountingOracle::new()).unwrap();
        b.step_iterations(8, &CountingOracle::new()).unwrap();
        assert_eq!(a.avg_strategy_for_node(0), b.avg_strategy_for_node(0));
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
    }
}
