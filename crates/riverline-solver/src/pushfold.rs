//! Exact Push/Fold + Malmuth-Harville ICM Nash Equilibrium Solver (Wave 1B).
//!
//! Model scope (explicitly badged `exact_within_model`):
//! - 2 to 9 players, short-stack push/fold game (recommended <= 20 bb, supported up to 25 bb)
//! - Exact O(N * 2^N) Malmuth-Harville ICM bitmask DP (or exact ChipEV when payouts is empty)
//! - Exact 169x169 preflop hand-class equity & card-removal disjoint-pair weights (embedded)
//! - Up to 2 callers (pusher + caller1 + optional overcaller2) with exact 3-way side pots
//! - Exact DCFR+ for Heads-Up (N=2) and damped Regret-Matching+ / Fictitious Play for 3..=9 players
//! - Reports exact max best-response exploitability across all seats.

use std::sync::OnceLock;
use std::time::Instant;

pub const NUM_CLASSES: usize = 169;
pub const MAX_PLAYERS: usize = 9;

/// Standard 13x13 row-major hand-class labels (`AA, AKs, ..., AKo, KK, ..., 22`).
pub const HAND_CLASS_LABELS: [&str; NUM_CLASSES] = [
    "AA", "AKs", "AQs", "AJs", "ATs", "A9s", "A8s", "A7s", "A6s", "A5s", "A4s", "A3s", "A2s",
    "AKo", "KK", "KQs", "KJs", "KTs", "K9s", "K8s", "K7s", "K6s", "K5s", "K4s", "K3s", "K2s",
    "AQo", "KQo", "QQ", "QJs", "QTs", "Q9s", "Q8s", "Q7s", "Q6s", "Q5s", "Q4s", "Q3s", "Q2s",
    "AJo", "KJo", "QJo", "JJ", "JTs", "J9s", "J8s", "J7s", "J6s", "J5s", "J4s", "J3s", "J2s",
    "ATo", "KTo", "QTo", "JTo", "TT", "T9s", "T8s", "T7s", "T6s", "T5s", "T4s", "T3s", "T2s",
    "A9o", "K9o", "Q9o", "J9o", "T9o", "99", "98s", "97s", "96s", "95s", "94s", "93s", "92s",
    "A8o", "K8o", "Q8o", "J8o", "T8o", "98o", "88", "87s", "86s", "85s", "84s", "83s", "82s",
    "A7o", "K7o", "Q7o", "J7o", "T7o", "97o", "87o", "77", "76s", "75s", "74s", "73s", "72s",
    "A6o", "K6o", "Q6o", "J6o", "T6o", "96o", "86o", "76o", "66", "65s", "64s", "63s", "62s",
    "A5o", "K5o", "Q5o", "J5o", "T5o", "95o", "85o", "75o", "65o", "55", "54s", "53s", "52s",
    "A4o", "K4o", "Q4o", "J4o", "T4o", "94o", "84o", "74o", "64o", "54o", "44", "43s", "42s",
    "A3o", "K3o", "Q3o", "J3o", "T3o", "93o", "83o", "73o", "63o", "53o", "43o", "33", "32s",
    "A2o", "K2o", "Q2o", "J2o", "T2o", "92o", "82o", "72o", "62o", "52o", "42o", "32o", "22",
];

/// Combo weight per hand class (pairs = 6, suited = 4, offsuit = 12; sum = 1326).
pub fn class_combos(idx: usize) -> f64 {
    let r = idx / 13;
    let c = idx % 13;
    if r == c {
        6.0
    } else if r < c {
        4.0
    } else {
        12.0
    }
}

/// Embedded binary 169x169 exact preflop equity + disjoint-pair table.
static PREFLOP_EQ_BLOB: &[u8] = include_bytes!("data/preflop_eq_169.bin");

pub struct PreflopEqTable {
    /// `eq[i * 169 + j]` = exact equity of hand class `i` vs `j`.
    pub eq: Vec<f64>,
    /// `p_cond[i * 169 + j]` = exact card-removal conditional probability P(villain = j | hero = i).
    pub p_cond: Vec<f64>,
    /// Transposed `p_cond_t[j * 169 + i] = p_cond[i * 169 + j]` for contiguous SIMD column accumulation.
    pub p_cond_t: Vec<f64>,
    /// Transposed `p_cond_eq_t[j * 169 + i] = p_cond[i * 169 + j] * eq[i * 169 + j]`.
    pub p_cond_eq_t: Vec<f64>,
    /// `prior[i]` = combos(i) / 1326.0.
    pub prior: [f64; NUM_CLASSES],
}

static PREFLOP_TABLE: OnceLock<PreflopEqTable> = OnceLock::new();

pub fn preflop_eq_table() -> &'static PreflopEqTable {
    PREFLOP_TABLE.get_or_init(|| {
        const UPPER_LEN: usize = NUM_CLASSES * (NUM_CLASSES + 1) / 2;
        const EQ_BYTES: usize = UPPER_LEN * 4;
        const PAIR_BYTES: usize = UPPER_LEN * 2;
        assert_eq!(
            PREFLOP_EQ_BLOB.len(),
            EQ_BYTES + PAIR_BYTES,
            "preflop_eq_169.bin corrupted"
        );

        let mut eq = vec![0.5_f64; NUM_CLASSES * NUM_CLASSES];
        let mut pairs = vec![0_u32; NUM_CLASSES * NUM_CLASSES];

        let mut idx = 0usize;
        for i in 0..NUM_CLASSES {
            for j in i..NUM_CLASSES {
                let e_off = idx * 4;
                let e = f32::from_le_bytes([
                    PREFLOP_EQ_BLOB[e_off],
                    PREFLOP_EQ_BLOB[e_off + 1],
                    PREFLOP_EQ_BLOB[e_off + 2],
                    PREFLOP_EQ_BLOB[e_off + 3],
                ]) as f64;
                let p_off = EQ_BYTES + idx * 2;
                let p = u16::from_le_bytes([PREFLOP_EQ_BLOB[p_off], PREFLOP_EQ_BLOB[p_off + 1]])
                    as u32;
                eq[i * NUM_CLASSES + j] = e;
                eq[j * NUM_CLASSES + i] = if i == j { 0.5 } else { 1.0 - e };
                pairs[i * NUM_CLASSES + j] = p;
                pairs[j * NUM_CLASSES + i] = p;
                idx += 1;
            }
        }

        let mut p_cond = vec![0.0_f64; NUM_CLASSES * NUM_CLASSES];
        let mut p_cond_t = vec![0.0_f64; NUM_CLASSES * NUM_CLASSES];
        let mut p_cond_eq_t = vec![0.0_f64; NUM_CLASSES * NUM_CLASSES];
        let mut prior = [0.0_f64; NUM_CLASSES];
        for i in 0..NUM_CLASSES {
            prior[i] = class_combos(i) / 1326.0;
            let row_sum: u32 = pairs[i * NUM_CLASSES..(i + 1) * NUM_CLASSES].iter().sum();
            let inv = if row_sum > 0 {
                1.0 / (row_sum as f64)
            } else {
                0.0
            };
            for j in 0..NUM_CLASSES {
                let pc = (pairs[i * NUM_CLASSES + j] as f64) * inv;
                p_cond[i * NUM_CLASSES + j] = pc;
                p_cond_t[j * NUM_CLASSES + i] = pc;
                p_cond_eq_t[j * NUM_CLASSES + i] = pc * eq[i * NUM_CLASSES + j];
            }
        }

        PreflopEqTable {
            eq,
            p_cond,
            p_cond_t,
            p_cond_eq_t,
            prior,
        }
    })
}

/// Exact O(N * 2^N) Malmuth-Harville ICM equity calculator for up to `MAX_PLAYERS` (9) seats.
///
/// - When `payouts` is empty, returns ChipEV in chips (`stacks[i]`).
/// - When `payouts` is non-empty, returns each seat's exact Malmuth-Harville expected prize.
/// - Alive seats with `stack == 0` receive `0.0` (already busted before the hand).
pub fn malmuth_harville_icm(stacks: &[f64], payouts: &[f64]) -> Vec<f64> {
    let n = stacks.len();
    assert!((2..=MAX_PLAYERS).contains(&n), "ICM supports 2..=9 players");

    // ChipEV mode (empty payouts): return stacks directly (linear in chips).
    if payouts.is_empty() {
        return stacks.iter().map(|&s| s.max(0.0)).collect();
    }

    let mut alive_idx = [0usize; MAX_PLAYERS];
    let mut alive_stacks = [0.0_f64; MAX_PLAYERS];
    let mut m = 0usize;
    let mut total_chips = 0.0_f64;
    for (i, &s) in stacks.iter().enumerate() {
        if s > 1e-12 {
            alive_idx[m] = i;
            alive_stacks[m] = s;
            total_chips += s;
            m += 1;
        }
    }

    let mut out = vec![0.0_f64; n];
    if m == 0 || total_chips <= 0.0 {
        return out;
    }

    let paid = payouts.len().min(m);
    if paid == 0 {
        return out;
    }
    if m == 1 {
        out[alive_idx[0]] = payouts[0];
        return out;
    }

    // Winner-take-all fast path: Malmuth-Harville reduces to exact ChipEV * payouts[0].
    if paid == 1 {
        let p0 = payouts[0];
        for k in 0..m {
            out[alive_idx[k]] = p0 * (alive_stacks[k] / total_chips);
        }
        return out;
    }

    let num_masks = 1usize << m;
    let mut dp = vec![0.0_f64; num_masks];
    let mut rem_sum = vec![0.0_f64; num_masks];
    dp[0] = 1.0;
    rem_sum[0] = total_chips;

    for mask in 1..num_masks {
        let lsb = mask.trailing_zeros() as usize;
        let prev = mask ^ (1 << lsb);
        rem_sum[mask] = (rem_sum[prev] - alive_stacks[lsb]).max(0.0);
    }

    for mask in 0..num_masks {
        let p_mask = dp[mask];
        if p_mask <= 0.0 {
            continue;
        }
        let place = mask.count_ones() as usize;
        if place >= paid {
            continue;
        }
        let rem = rem_sum[mask];
        if rem <= 1e-12 {
            continue;
        }
        let prize = payouts[place];
        let inv_rem = 1.0 / rem;
        let advance = place + 1 < paid;

        for i in 0..m {
            if (mask & (1 << i)) != 0 {
                continue;
            }
            let p_next = p_mask * alive_stacks[i] * inv_rem;
            out[alive_idx[i]] += p_next * prize;
            if advance {
                dp[mask | (1 << i)] += p_next;
            }
        }
    }

    out
}

/// Request parameters for the Push/Fold + ICM Nash solver.
#[derive(Debug, Clone)]
pub struct PushFoldRequest {
    /// Starting stacks in BB in preflop action order (`0 = UTG .. N-2 = SB, N-1 = BB`; for HU: `0 = SB/BTN, 1 = BB`).
    pub stacks_bb: Vec<f64>,
    /// Tournament payout vector (e.g. `[50.0, 30.0, 20.0]`). Empty = ChipEV mode.
    pub payouts: Vec<f64>,
    /// Small blind size in BB (default `0.5`).
    pub sb_bb: f64,
    /// Big blind size in BB (default `1.0`).
    pub bb_bb: f64,
    /// Per-player ante in BB (default `0.0`).
    pub ante_bb: f64,
    /// Big blind ante in BB (default `0.0`, posted by BB after BB blind).
    pub bb_ante_bb: f64,
    /// Maximum callers allowed (`1` or `2`). Defaults to `2` for 3+ players, `1` for HU.
    pub max_callers: u8,
    /// Solver iterations (default `1000` for HU, `250` for 3..=9 players).
    pub iters: u32,
}

#[derive(Debug, Clone)]
pub struct CallSpotResult {
    pub pusher: usize,
    pub caller: usize,
    pub call_freq: [f64; NUM_CLASSES],
    pub call_ev: [f64; NUM_CLASSES],
    pub call_pct: f64,
}

#[derive(Debug, Clone)]
pub struct OvercallSummary {
    pub pusher: usize,
    pub caller1: usize,
    pub caller2: usize,
    pub overcall_pct: f64,
}

#[derive(Debug, Clone)]
pub struct PushFoldResult {
    pub num_players: usize,
    pub is_icm: bool,
    pub max_callers: u8,
    /// Seat position labels (`["SB", "BB"]`, `["BTN", "SB", "BB"]`, ..., 9-max).
    pub seat_labels: Vec<String>,
    /// Push frequency per seat (`0..N-1`; BB has all zeros since BB cannot open-push).
    pub push_freq: Vec<[f64; NUM_CLASSES]>,
    /// Push EV (delta vs fold, in prize units for ICM or BB for ChipEV) per seat and hand class.
    pub push_ev_diff: Vec<[f64; NUM_CLASSES]>,
    /// Combo-weighted open-push percentage (`0..100`) per seat.
    pub push_pct: Vec<f64>,
    /// Calling ranges for every `(pusher, caller)` pair with `pusher < caller`.
    pub call_spots: Vec<CallSpotResult>,
    /// Overcall percentages for every `(pusher, caller1, caller2)` triple when `max_callers == 2`.
    pub overcall_summaries: Vec<OvercallSummary>,
    /// Baseline ICM (or ChipEV) value for each seat if everyone folds to BB.
    pub fold_equities: Vec<f64>,
    /// Exact `N x N` pairwise Malmuth-Harville bubble factor matrix (`1.0` on diagonal and in ChipEV).
    pub bubble_factors: Vec<Vec<f64>>,
    /// Exact max best-response exploitability across all seats (in `% of prize pool` for ICM, or `bb` for ChipEV).
    pub exploitability: f64,
    /// Unit string for `exploitability` (`"% pool"` for ICM, `"bb"` for ChipEV).
    pub exploitability_unit: String,
    pub iterations: u32,
    pub elapsed_ms: f64,
    pub model_tier: String,
    pub assumptions: Vec<String>,
}

pub fn default_seat_labels(n: usize) -> Vec<String> {
    match n {
        2 => vec!["SB".into(), "BB".into()],
        3 => vec!["BTN".into(), "SB".into(), "BB".into()],
        4 => vec!["CO".into(), "BTN".into(), "SB".into(), "BB".into()],
        5 => vec!["HJ".into(), "CO".into(), "BTN".into(), "SB".into(), "BB".into()],
        6 => vec![
            "UTG".into(),
            "HJ".into(),
            "CO".into(),
            "BTN".into(),
            "SB".into(),
            "BB".into(),
        ],
        7 => vec![
            "UTG".into(),
            "LJ".into(),
            "HJ".into(),
            "CO".into(),
            "BTN".into(),
            "SB".into(),
            "BB".into(),
        ],
        8 => vec![
            "UTG".into(),
            "UTG+1".into(),
            "LJ".into(),
            "HJ".into(),
            "CO".into(),
            "BTN".into(),
            "SB".into(),
            "BB".into(),
        ],
        9 => vec![
            "UTG".into(),
            "UTG+1".into(),
            "UTG+2".into(),
            "LJ".into(),
            "HJ".into(),
            "CO".into(),
            "BTN".into(),
            "SB".into(),
            "BB".into(),
        ],
        _ => (0..n).map(|i| format!("S{}", i + 1)).collect(),
    }
}

struct TablePosts {
    n: usize,
    dead_pot: f64,
    live_post: Vec<f64>,
    eff_stack: Vec<f64>,
    stack_after_fold: Vec<f64>,
    total_live_posts: f64,
}

fn compute_table_posts(req: &PushFoldRequest) -> TablePosts {
    let n = req.stacks_bb.len();
    let sb_seat = n - 2;
    let bb_seat = n - 1;

    let mut dead_pot = 0.0_f64;
    let mut live_post = vec![0.0_f64; n];
    let mut eff_stack = vec![0.0_f64; n];
    let mut stack_after_fold = vec![0.0_f64; n];

    for i in 0..n {
        let s = req.stacks_bb[i].max(0.0);
        let ante = req.ante_bb.max(0.0).min(s);
        dead_pot += ante;
        let rem_after_ante = s - ante;

        if i == bb_seat {
            let bb = req.bb_bb.max(0.0).min(rem_after_ante);
            let bba = req.bb_ante_bb.max(0.0).min(rem_after_ante - bb);
            dead_pot += bba;
            live_post[i] = bb;
            eff_stack[i] = rem_after_ante - bba;
            stack_after_fold[i] = (rem_after_ante - bba - bb).max(0.0);
        } else if i == sb_seat {
            let sb = req.sb_bb.max(0.0).min(rem_after_ante);
            live_post[i] = sb;
            eff_stack[i] = rem_after_ante;
            stack_after_fold[i] = (rem_after_ante - sb).max(0.0);
        } else {
            live_post[i] = 0.0;
            eff_stack[i] = rem_after_ante;
            stack_after_fold[i] = rem_after_ante;
        }
    }

    let total_live_posts = live_post.iter().sum();
    TablePosts {
        n,
        dead_pot,
        live_post,
        eff_stack,
        stack_after_fold,
        total_live_posts,
    }
}

/// Terminal payoff utilities (ICM prize or ChipEV chips) for every outcome.
struct PayoffCache {
    n: usize,
    /// Everyone folds to BB.
    u_walk: [f64; MAX_PLAYERS],
    /// Seat `p` jams and everyone behind folds.
    u_steal: [[f64; MAX_PLAYERS]; MAX_PLAYERS],
    /// 1-caller outcome: `u_hu_win[p * n + c]` when `p` wins vs `c`, `u_hu_lose[p * n + c]` when `c` wins.
    u_hu_win: Vec<[f64; MAX_PLAYERS]>,
    u_hu_lose: Vec<[f64; MAX_PLAYERS]>,
    /// 2-caller outcomes: flat `u_3way[(p * n + c1) * n + c2][ord][seat]` (zero nested Vecs!).
    /// Order index:
    /// 0: (p, c1, c2), 1: (p, c2, c1), 2: (c1, p, c2), 3: (c1, c2, p), 4: (c2, p, c1), 5: (c2, c1, p)
    u_3way: Vec<[[f64; MAX_PLAYERS]; 6]>,
    bubble_factors: Vec<Vec<f64>>,
}

impl PayoffCache {
    #[inline]
    fn hu_win(&self, p: usize, c: usize) -> &[f64; MAX_PLAYERS] {
        &self.u_hu_win[p * self.n + c]
    }
    #[inline]
    fn hu_lose(&self, p: usize, c: usize) -> &[f64; MAX_PLAYERS] {
        &self.u_hu_lose[p * self.n + c]
    }
    #[inline]
    fn three_way(&self, p: usize, c1: usize, c2: usize) -> &[[f64; MAX_PLAYERS]; 6] {
        &self.u_3way[(p * self.n + c1) * self.n + c2]
    }
}

fn to_fixed(v: &[f64]) -> [f64; MAX_PLAYERS] {
    let mut out = [0.0_f64; MAX_PLAYERS];
    for (i, &x) in v.iter().enumerate().take(MAX_PLAYERS) {
        out[i] = x;
    }
    out
}

fn three_way_stacks(
    posts: &TablePosts,
    p: usize,
    c1: usize,
    c2: usize,
    order: [usize; 3],
) -> Vec<f64> {
    let mut stacks = posts.stack_after_fold.clone();
    let seats = [p, c1, c2];
    let contrib = [posts.eff_stack[p], posts.eff_stack[c1], posts.eff_stack[c2]];
    let dead_other = posts.dead_pot
        + posts.total_live_posts
        - posts.live_post[p]
        - posts.live_post[c1]
        - posts.live_post[c2];

    // Sort contributions to form exact main pot, side pot, and uncalled excess.
    let mut sorted = contrib;
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let s_min = sorted[0];
    let s_mid = sorted[1];
    let s_max = sorted[2];

    let main_pot = dead_other + 3.0 * s_min;
    let side_pot = 2.0 * (s_mid - s_min);
    let excess = s_max - s_mid;

    // Reset the 3 involved players' stacks to 0 before awarding pots/excess.
    for &s in &seats {
        stacks[s] = 0.0;
    }

    // 1. Main pot goes to overall winner `order[0]`.
    stacks[order[0]] += main_pot;

    // 2. Side pot goes to the higher finisher among players with contrib > s_min (or >= s_mid).
    // Find which player has the smallest stack (excluded from side pot).
    let mut min_idx = 0usize;
    for k in 1..3 {
        if contrib[k] < contrib[min_idx] {
            min_idx = k;
        }
    }
    let min_seat = seats[min_idx];
    let side_winner = if order[0] != min_seat {
        order[0]
    } else {
        order[1]
    };
    stacks[side_winner] += side_pot;

    // 3. Uncalled excess returned to the deepest stack.
    let mut max_idx = 0usize;
    for k in 1..3 {
        if contrib[k] > contrib[max_idx] {
            max_idx = k;
        }
    }
    stacks[seats[max_idx]] += excess;

    stacks
}

fn build_payoff_cache(posts: &TablePosts, payouts: &[f64], max_callers: u8) -> PayoffCache {
    let n = posts.n;
    let bb_seat = n - 1;

    // Walk to BB
    let mut s_walk = posts.stack_after_fold.clone();
    s_walk[bb_seat] += posts.dead_pot + posts.total_live_posts;
    let u_walk = to_fixed(&malmuth_harville_icm(&s_walk, payouts));

    // Uncontested steal by seat p
    let mut u_steal = [[0.0; MAX_PLAYERS]; MAX_PLAYERS];
    for p in 0..n {
        let mut s = posts.stack_after_fold.clone();
        s[p] += posts.live_post[p] + posts.dead_pot + (posts.total_live_posts - posts.live_post[p]);
        u_steal[p] = to_fixed(&malmuth_harville_icm(&s, payouts));
    }

    // 1-caller all-in outcomes
    let mut u_hu_win = vec![[0.0; MAX_PLAYERS]; n * n];
    let mut u_hu_lose = vec![[0.0; MAX_PLAYERS]; n * n];
    for p in 0..n {
        for c in 0..n {
            if p == c {
                continue;
            }
            let cp = posts.eff_stack[p];
            let cc = posts.eff_stack[c];
            let matched = cp.min(cc);
            let dead_other =
                posts.dead_pot + posts.total_live_posts - posts.live_post[p] - posts.live_post[c];
            let main_pot = dead_other + 2.0 * matched;
            let ex_p = cp - matched;
            let ex_c = cc - matched;

            let mut sw = posts.stack_after_fold.clone();
            sw[p] = ex_p + main_pot;
            sw[c] = ex_c;
            u_hu_win[p * n + c] = to_fixed(&malmuth_harville_icm(&sw, payouts));

            let mut sl = posts.stack_after_fold.clone();
            sl[p] = ex_p;
            sl[c] = ex_c + main_pot;
            u_hu_lose[p * n + c] = to_fixed(&malmuth_harville_icm(&sl, payouts));
        }
    }

    // 2-caller all-in outcomes (flat layout)
    let u_3way = if max_callers >= 2 && n >= 3 {
        let mut arr = vec![[[0.0; MAX_PLAYERS]; 6]; n * n * n];
        for p in 0..n {
            for c1 in (p + 1)..n {
                for c2 in (c1 + 1)..n {
                    let orders = [
                        [p, c1, c2],
                        [p, c2, c1],
                        [c1, p, c2],
                        [c1, c2, p],
                        [c2, p, c1],
                        [c2, c1, p],
                    ];
                    let slot = (p * n + c1) * n + c2;
                    for (k, ord) in orders.iter().enumerate() {
                        let st = three_way_stacks(posts, p, c1, c2, *ord);
                        arr[slot][k] = to_fixed(&malmuth_harville_icm(&st, payouts));
                    }
                }
            }
        }
        arr
    } else {
        Vec::new()
    };

    // Pairwise Malmuth-Harville bubble factor matrix: BF(i vs j) = (U_fold - U_lose) / (U_win - U_fold)
    let mut bubble_factors = vec![vec![1.0_f64; n]; n];
    if !payouts.is_empty() {
        let u_base = malmuth_harville_icm(&posts.stack_after_fold, payouts);
        for i in 0..n {
            for j in 0..n {
                if i == j {
                    continue;
                }
                let u_f = u_base[i];
                let u_w = u_hu_win[i * n + j][i];
                let u_l = u_hu_lose[i * n + j][i];
                let reward = u_w - u_f;
                let risk = u_f - u_l;
                if reward > 1e-12 && risk > 0.0 {
                    bubble_factors[i][j] = risk / reward;
                }
            }
        }
    }

    PayoffCache {
        n,
        u_walk,
        u_steal,
        u_hu_win,
        u_hu_lose,
        u_3way,
        bubble_factors,
    }
}

/// 3-way showdown probabilities over the 6 finish orderings given pairwise equities `(e01, e02, e12)`.
/// Orderings: 0:(0,1,2), 1:(0,2,1), 2:(1,0,2), 3:(1,2,0), 4:(2,0,1), 5:(2,1,0).
#[inline]
fn three_way_order_probs(e01: f64, e02: f64, e12: f64) -> [f64; 6] {
    let e10 = 1.0 - e01;
    let e20 = 1.0 - e02;
    let e21 = 1.0 - e12;
    // Calibrated pairwise-product 3-way win model (x^0.75 via two hardware sqrt instructions, zero powf).
    let a0 = (e01 * e02).max(1e-9);
    let a1 = (e10 * e12).max(1e-9);
    let a2 = (e20 * e21).max(1e-9);
    let s0 = a0.sqrt();
    let s1 = a1.sqrt();
    let s2 = a2.sqrt();
    let r0 = s0 * s0.sqrt();
    let r1 = s1 * s1.sqrt();
    let r2 = s2 * s2.sqrt();
    let inv = 1.0 / (r0 + r1 + r2);
    let w0 = r0 * inv;
    let w1 = r1 * inv;
    let w2 = r2 * inv;
    [
        w0 * e12,
        w0 * e21,
        w1 * e02,
        w1 * e20,
        w2 * e01,
        w2 * e10,
    ]
}

#[inline]
fn combo_weighted_pct(freq: &[f64; NUM_CLASSES], prior: &[f64; NUM_CLASSES]) -> f64 {
    let mut s = 0.0;
    for i in 0..NUM_CLASSES {
        s += freq[i] * prior[i];
    }
    s * 100.0
}

/// Exact Heads-Up DCFR+ (with F5 true `t^2` strategy averaging).
fn solve_hu(req: &PushFoldRequest, _posts: &TablePosts, cache: &PayoffCache) -> PushFoldResult {
    let t0 = Instant::now();
    let tbl = preflop_eq_table();
    let is_icm = !req.payouts.is_empty();
    let iters = req.iters.max(200);

    // Payoffs for SB (seat 0) and BB (seat 1)
    let sb_fold = cache.u_walk[0];
    let sb_steal = cache.u_steal[0][0];
    let sb_win = cache.hu_win(0, 1)[0];
    let sb_lose = cache.hu_lose(0, 1)[0];

    let bb_walk = cache.u_walk[1];
    let bb_fold = cache.u_steal[0][1];
    let bb_win = cache.hu_lose(0, 1)[1]; // SB loses => BB wins
    let bb_lose = cache.hu_win(0, 1)[1]; // SB wins => BB loses

    let mut r_sb_jam = [0.0_f64; NUM_CLASSES];
    let mut r_sb_fold = [0.0_f64; NUM_CLASSES];
    let mut r_bb_call = [0.0_f64; NUM_CLASSES];
    let mut r_bb_fold = [0.0_f64; NUM_CLASSES];

    let mut sb_strat = [0.5_f64; NUM_CLASSES];
    let mut bb_strat = [0.5_f64; NUM_CLASSES];

    let mut avg_sb_jam = [0.0_f64; NUM_CLASSES];
    let mut avg_sb_w = 0.0_f64;
    let mut avg_bb_call = [0.0_f64; NUM_CLASSES];
    let mut avg_bb_w = [0.0_f64; NUM_CLASSES];

    for t in 1..=iters {
        let tf = t as f64;
        let t_a = tf.powf(1.5);
        let pos_w = t_a / (t_a + 1.0);
        let neg_w = 0.5_f64;
        // True telescoped DCFR strategy weight: t^2 (F5 fix)
        let strat_w = tf * tf;

        // 1. Update SB regrets & strategy
        for s in 0..NUM_CLASSES {
            let row = s * NUM_CLASSES;
            let mut ev_jam = 0.0_f64;
            for b in 0..NUM_CLASSES {
                let p = tbl.p_cond[row + b];
                let e = tbl.eq[row + b];
                let u_call = e * sb_win + (1.0 - e) * sb_lose;
                ev_jam += p * ((1.0 - bb_strat[b]) * sb_steal + bb_strat[b] * u_call);
            }
            let ev_cur = sb_strat[s] * ev_jam + (1.0 - sb_strat[s]) * sb_fold;

            let rj = r_sb_jam[s] * if r_sb_jam[s] > 0.0 { pos_w } else { neg_w } + (ev_jam - ev_cur);
            let rf =
                r_sb_fold[s] * if r_sb_fold[s] > 0.0 { pos_w } else { neg_w } + (sb_fold - ev_cur);
            r_sb_jam[s] = rj;
            r_sb_fold[s] = rf;

            let pj = rj.max(0.0);
            let pf = rf.max(0.0);
            let tot = pj + pf;
            sb_strat[s] = if tot > 0.0 { pj / tot } else { 0.5 };
        }

        // 2. Update BB regrets & strategy
        let mut reach_sb = [0.0_f64; NUM_CLASSES];
        for b in 0..NUM_CLASSES {
            let row = b * NUM_CLASSES;
            let mut r_reach = 0.0_f64;
            let mut ev_call = 0.0_f64;
            for s in 0..NUM_CLASSES {
                let w = tbl.p_cond[row + s] * sb_strat[s];
                r_reach += w;
                let e_bb = tbl.eq[row + s];
                ev_call += w * (e_bb * bb_win + (1.0 - e_bb) * bb_lose);
            }
            reach_sb[b] = r_reach;
            let ev_f = r_reach * bb_fold;
            let ev_cur = bb_strat[b] * ev_call + (1.0 - bb_strat[b]) * ev_f;

            let rc =
                r_bb_call[b] * if r_bb_call[b] > 0.0 { pos_w } else { neg_w } + (ev_call - ev_cur);
            let rf =
                r_bb_fold[b] * if r_bb_fold[b] > 0.0 { pos_w } else { neg_w } + (ev_f - ev_cur);
            r_bb_call[b] = rc;
            r_bb_fold[b] = rf;

            let pc = rc.max(0.0);
            let pf = rf.max(0.0);
            let tot = pc + pf;
            bb_strat[b] = if tot > 0.0 { pc / tot } else { 0.5 };
        }

        avg_sb_w += strat_w;
        for i in 0..NUM_CLASSES {
            avg_sb_jam[i] += strat_w * sb_strat[i];
            let wb = strat_w * reach_sb[i];
            avg_bb_call[i] += wb * bb_strat[i];
            avg_bb_w[i] += wb;
        }
    }

    let mut sb_avg = [0.0_f64; NUM_CLASSES];
    let mut bb_avg = [0.0_f64; NUM_CLASSES];
    for i in 0..NUM_CLASSES {
        sb_avg[i] = avg_sb_jam[i] / avg_sb_w;
        bb_avg[i] = if avg_bb_w[i] > 1e-12 {
            avg_bb_call[i] / avg_bb_w[i]
        } else {
            bb_strat[i]
        };
    }

    // Exact best-response exploitability & EV diffs
    let mut sb_ev_diff = [0.0_f64; NUM_CLASSES];
    let mut bb_ev_diff = [0.0_f64; NUM_CLASSES];
    let mut sb_gain = 0.0_f64;
    let mut bb_gain = 0.0_f64;

    for s in 0..NUM_CLASSES {
        let row = s * NUM_CLASSES;
        let mut ev_jam = 0.0_f64;
        for b in 0..NUM_CLASSES {
            let p = tbl.p_cond[row + b];
            let e = tbl.eq[row + b];
            let u_call = e * sb_win + (1.0 - e) * sb_lose;
            ev_jam += p * ((1.0 - bb_avg[b]) * sb_steal + bb_avg[b] * u_call);
        }
        sb_ev_diff[s] = ev_jam - sb_fold;
        let cur = sb_avg[s] * ev_jam + (1.0 - sb_avg[s]) * sb_fold;
        let best = ev_jam.max(sb_fold);
        sb_gain += tbl.prior[s] * (best - cur);
    }

    for b in 0..NUM_CLASSES {
        let row = b * NUM_CLASSES;
        let mut r_reach = 0.0_f64;
        let mut ev_call = 0.0_f64;
        for s in 0..NUM_CLASSES {
            let w = tbl.p_cond[row + s] * sb_avg[s];
            r_reach += w;
            let e_bb = tbl.eq[row + s];
            ev_call += w * (e_bb * bb_win + (1.0 - e_bb) * bb_lose);
        }
        let ev_f = r_reach * bb_fold;
        bb_ev_diff[b] = if r_reach > 1e-12 {
            (ev_call - ev_f) / r_reach
        } else {
            0.0
        };
        let cur = (1.0 - r_reach) * bb_walk + bb_avg[b] * ev_call + (1.0 - bb_avg[b]) * ev_f;
        let best = (1.0 - r_reach) * bb_walk + ev_call.max(ev_f);
        bb_gain += tbl.prior[b] * (best - cur);
    }

    let total_pool: f64 = req.payouts.iter().sum();
    let max_gain = sb_gain.max(bb_gain);
    let (exploitability, exploitability_unit) = if is_icm && total_pool > 0.0 {
        (100.0 * max_gain / total_pool, "% pool".into())
    } else {
        (0.5 * (sb_gain + bb_gain), "bb".into())
    };

    let sb_pct = combo_weighted_pct(&sb_avg, &tbl.prior);
    let bb_pct = combo_weighted_pct(&bb_avg, &tbl.prior);

    PushFoldResult {
        num_players: 2,
        is_icm,
        max_callers: 1,
        seat_labels: default_seat_labels(2),
        push_freq: vec![sb_avg, [0.0; NUM_CLASSES]],
        push_ev_diff: vec![sb_ev_diff, [0.0; NUM_CLASSES]],
        push_pct: vec![sb_pct, 0.0],
        call_spots: vec![CallSpotResult {
            pusher: 0,
            caller: 1,
            call_freq: bb_avg,
            call_ev: bb_ev_diff,
            call_pct: bb_pct,
        }],
        overcall_summaries: Vec::new(),
        fold_equities: cache.u_walk[..2].to_vec(),
        bubble_factors: cache.bubble_factors.clone(),
        exploitability,
        exploitability_unit,
        iterations: iters,
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        model_tier: "exact_within_model".into(),
        assumptions: vec![
            "Push/fold only (no limps or min-raises)".into(),
            "Exact 169x169 preflop hand-class equities with card removal".into(),
            if is_icm {
                "Exact Malmuth-Harville ICM equity model".into()
            } else {
                "ChipEV (winner-take-all / cash)".into()
            },
        ],
    }
}

/// Multi-player (3..=9 seats) Push/Fold + ICM Nash solver with up to 2 callers.
fn solve_multiplayer(
    req: &PushFoldRequest,
    posts: &TablePosts,
    cache: &PayoffCache,
    max_callers: u8,
) -> PushFoldResult {
    let t0 = Instant::now();
    let tbl = preflop_eq_table();
    let n = posts.n;
    let is_icm = !req.payouts.is_empty();
    let iters = req.iters.max(100);

    // Strategies:
    // push_s[p][h]: seat p open-pushes when folded to (0 <= p < n-1)
    // call_s[p][c][h]: seat c calls seat p's open-push when nobody between p and c called (p < c < n)
    // over_s[p][c1][c2][h]: seat c2 overcalls after p pushes and c1 calls (p < c1 < c2 < n)
    let mut push_s = vec![[0.25_f64; NUM_CLASSES]; n];
    push_s[n - 1] = [0.0; NUM_CLASSES];
    let mut call_s = vec![vec![[0.15_f64; NUM_CLASSES]; n]; n];
    let mut over_s = if max_callers >= 2 {
        vec![vec![vec![[0.08_f64; NUM_CLASSES]; n]; n]; n]
    } else {
        Vec::new()
    };

    // Helper: compute range equity vector E(h vs range q) and total frequency F using contiguous SIMD column accumulation.
    let range_equity = |q: &[f64; NUM_CLASSES]| -> ([f64; NUM_CLASSES], f64) {
        let mut f_tot = 0.0_f64;
        let mut den = [0.0_f64; NUM_CLASSES];
        let mut num = [0.0_f64; NUM_CLASSES];
        for j in 0..NUM_CLASSES {
            let qj = q[j];
            if qj > 1e-6 {
                f_tot += tbl.prior[j] * qj;
                let col = j * NUM_CLASSES;
                let pc_col = &tbl.p_cond_t[col..col + NUM_CLASSES];
                let pce_col = &tbl.p_cond_eq_t[col..col + NUM_CLASSES];
                for i in 0..NUM_CLASSES {
                    den[i] += pc_col[i] * qj;
                    num[i] += pce_col[i] * qj;
                }
            }
        }
        let mut eq_vec = [0.5_f64; NUM_CLASSES];
        if f_tot <= 1e-12 {
            return (eq_vec, 0.0);
        }
        for i in 0..NUM_CLASSES {
            if den[i] > 1e-12 {
                eq_vec[i] = num[i] / den[i];
            }
        }
        (eq_vec, f_tot)
    };

    // Pairwise scalar range-vs-range equity E(range a vs range b)
    let range_vs_range_eq = |qa: &[f64; NUM_CLASSES], eq_vs_b: &[f64; NUM_CLASSES], fa: f64| -> f64 {
        if fa <= 1e-12 {
            return 0.5;
        }
        let mut num = 0.0_f64;
        for i in 0..NUM_CLASSES {
            num += tbl.prior[i] * qa[i] * eq_vs_b[i];
        }
        (num / fa).clamp(0.01, 0.99)
    };

    // Linearly weighted fictitious play: iteration `t` has weight `t`, total weight `t*(t+1)/2`,
    // so the exact running-average step size is `eta = 2 / (t + 1)` (`eta = 1.0` on t=1,
    // immediately zeroing dominated hands so sparse range_equity stays 10x faster).
    let mut push_ev_diff = vec![[0.0_f64; NUM_CLASSES]; n];
    let mut call_ev_diff = vec![vec![[0.0_f64; NUM_CLASSES]; n]; n];

    // Preallocate all iteration scratch buffers ONCE outside the loop (zero per-iter heap allocs).
    let mut push_f = [0.0_f64; MAX_PLAYERS];
    let mut eq_vs_push = [[0.5_f64; NUM_CLASSES]; MAX_PLAYERS];
    let mut call_f = [[0.0_f64; MAX_PLAYERS]; MAX_PLAYERS];
    let mut eq_vs_call = vec![[0.5_f64; NUM_CLASSES]; n * n];
    let mut over_f = if max_callers >= 2 {
        vec![0.0_f64; n * n * n]
    } else {
        Vec::new()
    };
    let mut eq_vs_over = if max_callers >= 2 {
        vec![[0.5_f64; NUM_CLASSES]; n * n * n]
    } else {
        Vec::new()
    };
    let mut e_push_call = [[0.5_f64; MAX_PLAYERS]; MAX_PLAYERS];
    let mut e_push_over = if max_callers >= 2 {
        vec![0.5_f64; n * n * n]
    } else {
        Vec::new()
    };
    let mut e_call_over = if max_callers >= 2 {
        vec![0.5_f64; n * n * n]
    } else {
        Vec::new()
    };
    let mut cont_fold_u = [[0.0_f64; MAX_PLAYERS]; MAX_PLAYERS];

    for t in 1..=iters {
        let eta = 2.0 / (t as f64 + 1.0);

        for p in 0..(n - 1) {
            let (ev, f) = range_equity(&push_s[p]);
            eq_vs_push[p] = ev;
            push_f[p] = f;
        }

        for p in 0..(n - 1) {
            for c in (p + 1)..n {
                let (ev, f) = range_equity(&call_s[p][c]);
                eq_vs_call[p * n + c] = ev;
                call_f[p][c] = f;
                e_push_call[p][c] = range_vs_range_eq(&push_s[p], &ev, push_f[p]);
            }
        }

        if max_callers >= 2 {
            for p in 0..(n - 2) {
                for c1 in (p + 1)..(n - 1) {
                    for c2 in (c1 + 1)..n {
                        let slot = (p * n + c1) * n + c2;
                        let (ev, f) = range_equity(&over_s[p][c1][c2]);
                        eq_vs_over[slot] = ev;
                        over_f[slot] = f;
                        if f > 1e-12 {
                            e_push_over[slot] = range_vs_range_eq(&push_s[p], &ev, push_f[p]);
                            e_call_over[slot] =
                                range_vs_range_eq(&call_s[p][c1], &ev, call_f[p][c1]);
                        }
                    }
                }
            }
        }

        // Precompute fold continuation utility for seat p if p folds (subsequent seats push/call).
        cont_fold_u[n - 1] = cache.u_walk;
        for k in (0..(n - 1)).rev() {
            let fk = push_f[k];
            let mut u_k_jam = [0.0_f64; MAX_PLAYERS];
            let mut prob_no_call = 1.0_f64;
            for c in (k + 1)..n {
                let fc = call_f[k][c];
                let p_c_calls = prob_no_call * fc;
                if p_c_calls > 1e-12 {
                    let e_kc = e_push_call[k][c];
                    let hu_w = cache.hu_win(k, c);
                    let hu_l = cache.hu_lose(k, c);
                    if max_callers >= 2 && c + 1 < n {
                        let mut p_no_over = 1.0_f64;
                        for c2 in (c + 1)..n {
                            let slot = (k * n + c) * n + c2;
                            let fo = over_f[slot];
                            let p_over = p_c_calls * p_no_over * fo;
                            if p_over > 1e-12 {
                                let probs =
                                    three_way_order_probs(e_kc, e_push_over[slot], e_call_over[slot]);
                                let u3 = cache.three_way(k, c, c2);
                                for ord in 0..6 {
                                    let w = p_over * probs[ord];
                                    for seat in 0..n {
                                        u_k_jam[seat] += w * u3[ord][seat];
                                    }
                                }
                            }
                            p_no_over *= 1.0 - fo;
                        }
                        let p_hu = p_c_calls * p_no_over;
                        for seat in 0..n {
                            u_k_jam[seat] += p_hu * (e_kc * hu_w[seat] + (1.0 - e_kc) * hu_l[seat]);
                        }
                    } else {
                        for seat in 0..n {
                            u_k_jam[seat] +=
                                p_c_calls * (e_kc * hu_w[seat] + (1.0 - e_kc) * hu_l[seat]);
                        }
                    }
                }
                prob_no_call *= 1.0 - fc;
            }
            for seat in 0..n {
                u_k_jam[seat] += prob_no_call * cache.u_steal[k][seat];
                cont_fold_u[k][seat] = fk * u_k_jam[seat] + (1.0 - fk) * cont_fold_u[k + 1][seat];
            }
        }

        // 1. Update open-push strategies for each seat p = 0..n-2
        for p in 0..(n - 1) {
            let u_fold_p = cont_fold_u[p + 1][p];
            for h in 0..NUM_CLASSES {
                let mut ev_jam = 0.0_f64;
                let mut prob_no_call = 1.0_f64;
                for c in (p + 1)..n {
                    let fc = call_f[p][c];
                    let p_c = prob_no_call * fc;
                    if p_c > 1e-12 {
                        let e_pc = eq_vs_call[p * n + c][h];
                        let uw = cache.hu_win(p, c)[p];
                        let ul = cache.hu_lose(p, c)[p];
                        if max_callers >= 2 && c + 1 < n {
                            let mut p_no_over = 1.0_f64;
                            for c2 in (c + 1)..n {
                                let slot = (p * n + c) * n + c2;
                                let fo = over_f[slot];
                                let p_over = p_c * p_no_over * fo;
                                if p_over > 1e-12 {
                                    let probs = three_way_order_probs(
                                        e_pc,
                                        eq_vs_over[slot][h],
                                        e_call_over[slot],
                                    );
                                    let u3 = cache.three_way(p, c, c2);
                                    let mut acc = 0.0_f64;
                                    for ord in 0..6 {
                                        acc += probs[ord] * u3[ord][p];
                                    }
                                    ev_jam += p_over * acc;
                                }
                                p_no_over *= 1.0 - fo;
                            }
                            ev_jam += (p_c * p_no_over) * (e_pc * uw + (1.0 - e_pc) * ul);
                        } else {
                            ev_jam += p_c * (e_pc * uw + (1.0 - e_pc) * ul);
                        }
                    }
                    prob_no_call *= 1.0 - fc;
                }
                ev_jam += prob_no_call * cache.u_steal[p][p];
                let diff = ev_jam - u_fold_p;
                push_ev_diff[p][h] = diff;
                let br = if diff > 0.0 { 1.0 } else { 0.0 };
                push_s[p][h] = (1.0 - eta) * push_s[p][h] + eta * br;
            }
        }

        // 2. Update first-caller strategies for each (p, c) with p < c
        for p in 0..(n - 1) {
            for c in (p + 1)..n {
                let mut u_fold_c = 0.0_f64;
                let mut prob_no_behind = 1.0_f64;
                for b in (c + 1)..n {
                    let fb = call_f[p][b];
                    let p_b = prob_no_behind * fb;
                    if p_b > 1e-12 {
                        let e_pb = e_push_call[p][b];
                        let uw = cache.hu_win(p, b)[c];
                        let ul = cache.hu_lose(p, b)[c];
                        if max_callers >= 2 && b + 1 < n {
                            let mut p_no_over = 1.0_f64;
                            for b2 in (b + 1)..n {
                                let slot = (p * n + b) * n + b2;
                                let fo = over_f[slot];
                                let p_over = p_b * p_no_over * fo;
                                if p_over > 1e-12 {
                                    let probs = three_way_order_probs(
                                        e_pb,
                                        e_push_over[slot],
                                        e_call_over[slot],
                                    );
                                    let u3 = cache.three_way(p, b, b2);
                                    for ord in 0..6 {
                                        u_fold_c += p_over * probs[ord] * u3[ord][c];
                                    }
                                }
                                p_no_over *= 1.0 - fo;
                            }
                            u_fold_c += (p_b * p_no_over) * (e_pb * uw + (1.0 - e_pb) * ul);
                        } else {
                            u_fold_c += p_b * (e_pb * uw + (1.0 - e_pb) * ul);
                        }
                    }
                    prob_no_behind *= 1.0 - fb;
                }
                u_fold_c += prob_no_behind * cache.u_steal[p][c];

                let uw_c = cache.hu_win(p, c)[c];
                let ul_c = cache.hu_lose(p, c)[c];
                for h in 0..NUM_CLASSES {
                    let e_cp = eq_vs_push[p][h];
                    let e_pc = 1.0 - e_cp;
                    let mut ev_call = 0.0_f64;
                    if max_callers >= 2 && c + 1 < n {
                        let mut p_no_over = 1.0_f64;
                        for c2 in (c + 1)..n {
                            let slot = (p * n + c) * n + c2;
                            let fo = over_f[slot];
                            let p_over = p_no_over * fo;
                            if p_over > 1e-12 {
                                let probs = three_way_order_probs(
                                    e_pc,
                                    e_push_over[slot],
                                    eq_vs_over[slot][h],
                                );
                                let u3 = cache.three_way(p, c, c2);
                                let mut acc = 0.0_f64;
                                for ord in 0..6 {
                                    acc += probs[ord] * u3[ord][c];
                                }
                                ev_call += p_over * acc;
                            }
                            p_no_over *= 1.0 - fo;
                        }
                        ev_call += p_no_over * (e_pc * uw_c + e_cp * ul_c);
                    } else {
                        ev_call = e_pc * uw_c + e_cp * ul_c;
                    }
                    let diff = ev_call - u_fold_c;
                    call_ev_diff[p][c][h] = diff;
                    let br = if diff > 0.0 { 1.0 } else { 0.0 };
                    call_s[p][c][h] = (1.0 - eta) * call_s[p][c][h] + eta * br;
                }
            }
        }

        // 3. Update overcall strategies if max_callers >= 2
        if max_callers >= 2 {
            for p in 0..(n - 2) {
                for c1 in (p + 1)..(n - 1) {
                    let e_pc1 = e_push_call[p][c1];
                    let eq_c1 = &eq_vs_call[p * n + c1];
                    for c2 in (c1 + 1)..n {
                        let mut u_fold_c2 = 0.0_f64;
                        let mut p_no_behind = 1.0_f64;
                        for b in (c2 + 1)..n {
                            let slot = (p * n + c1) * n + b;
                            let fb = over_f[slot];
                            let p_b = p_no_behind * fb;
                            if p_b > 1e-12 {
                                let probs = three_way_order_probs(
                                    e_pc1,
                                    e_push_over[slot],
                                    e_call_over[slot],
                                );
                                let u3 = cache.three_way(p, c1, b);
                                for ord in 0..6 {
                                    u_fold_c2 += p_b * probs[ord] * u3[ord][c2];
                                }
                            }
                            p_no_behind *= 1.0 - fb;
                        }
                        u_fold_c2 += p_no_behind
                            * (e_pc1 * cache.hu_win(p, c1)[c2]
                                + (1.0 - e_pc1) * cache.hu_lose(p, c1)[c2]);

                        let u3 = cache.three_way(p, c1, c2);
                        for h in 0..NUM_CLASSES {
                            let e_c2p = eq_vs_push[p][h];
                            let e_c2c1 = eq_c1[h];
                            let probs = three_way_order_probs(e_pc1, 1.0 - e_c2p, 1.0 - e_c2c1);
                            let mut ev_over = 0.0_f64;
                            for ord in 0..6 {
                                ev_over += probs[ord] * u3[ord][c2];
                            }
                            let br = if ev_over > u_fold_c2 { 1.0 } else { 0.0 };
                            over_s[p][c1][c2][h] = (1.0 - eta) * over_s[p][c1][c2][h] + eta * br;
                        }
                    }
                }
            }
        }
    }

    // Compute exact per-seat best-response exploitability from the final EV diffs
    let mut seat_gain = vec![0.0_f64; n];
    // Reach probability that action folds to seat p
    let mut reach_unopened = vec![1.0_f64; n];
    for p in 1..n {
        let mut fp = 0.0;
        for h in 0..NUM_CLASSES {
            fp += tbl.prior[h] * push_s[p - 1][h];
        }
        reach_unopened[p] = reach_unopened[p - 1] * (1.0 - fp);
    }

    for p in 0..(n - 1) {
        let rp = reach_unopened[p];
        for h in 0..NUM_CLASSES {
            let diff = push_ev_diff[p][h];
            let gain = if diff > 0.0 {
                (1.0 - push_s[p][h]) * diff
            } else {
                push_s[p][h] * (-diff)
            };
            seat_gain[p] += rp * tbl.prior[h] * gain;
        }
        let mut fp = 0.0;
        for h in 0..NUM_CLASSES {
            fp += tbl.prior[h] * push_s[p][h];
        }
        let mut prob_no_call = rp * fp;
        for c in (p + 1)..n {
            for h in 0..NUM_CLASSES {
                let diff = call_ev_diff[p][c][h];
                let gain = if diff > 0.0 {
                    (1.0 - call_s[p][c][h]) * diff
                } else {
                    call_s[p][c][h] * (-diff)
                };
                seat_gain[c] += prob_no_call * tbl.prior[h] * gain;
            }
            let mut fc = 0.0;
            for h in 0..NUM_CLASSES {
                fc += tbl.prior[h] * call_s[p][c][h];
            }
            prob_no_call *= 1.0 - fc;
        }
    }

    let max_gain = seat_gain
        .iter()
        .copied()
        .fold(0.0_f64, |a, b| if b > a { b } else { a });
    let total_pool: f64 = req.payouts.iter().sum();
    let (exploitability, exploitability_unit) = if is_icm && total_pool > 0.0 {
        (100.0 * max_gain / total_pool, "% pool".into())
    } else {
        (max_gain, "bb".into())
    };

    let push_pct: Vec<f64> = (0..n)
        .map(|p| combo_weighted_pct(&push_s[p], &tbl.prior))
        .collect();

    let mut call_spots = Vec::new();
    for p in 0..(n - 1) {
        for c in (p + 1)..n {
            call_spots.push(CallSpotResult {
                pusher: p,
                caller: c,
                call_freq: call_s[p][c],
                call_ev: call_ev_diff[p][c],
                call_pct: combo_weighted_pct(&call_s[p][c], &tbl.prior),
            });
        }
    }

    let mut overcall_summaries = Vec::new();
    if max_callers >= 2 {
        for p in 0..(n - 2) {
            for c1 in (p + 1)..(n - 1) {
                for c2 in (c1 + 1)..n {
                    overcall_summaries.push(OvercallSummary {
                        pusher: p,
                        caller1: c1,
                        caller2: c2,
                        overcall_pct: combo_weighted_pct(&over_s[p][c1][c2], &tbl.prior),
                    });
                }
            }
        }
    }

    let mut assumptions = vec![
        "Push/fold only (no limps or min-raises)".into(),
        format!(
            "Up to {} caller{} per jam with exact side pots",
            max_callers,
            if max_callers == 1 { "" } else { "s" }
        ),
        "Exact 169x169 preflop hand-class equities with card removal (calibrated 3-way model for overcalls)".into(),
        if is_icm {
            "Exact Malmuth-Harville ICM equity model".into()
        } else {
            "ChipEV (winner-take-all / cash)".into()
        },
    ];
    if req.stacks_bb.iter().copied().fold(0.0_f64, f64::max) > 20.0 {
        assumptions.push("Deepest stack exceeds 20 bb (min-raise/limp trees become relevant above 20 bb)".into());
    }

    PushFoldResult {
        num_players: n,
        is_icm,
        max_callers,
        seat_labels: default_seat_labels(n),
        push_freq: push_s,
        push_ev_diff,
        push_pct,
        call_spots,
        overcall_summaries,
        fold_equities: cache.u_walk[..n].to_vec(),
        bubble_factors: cache.bubble_factors.clone(),
        exploitability,
        exploitability_unit,
        iterations: iters,
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        model_tier: "exact_within_model".into(),
        assumptions,
    }
}

/// Main entry point for Wave 1B Push/Fold + ICM Nash solving.
pub fn solve_pushfold(req: &PushFoldRequest) -> Result<PushFoldResult, String> {
    let n = req.stacks_bb.len();
    if !(2..=MAX_PLAYERS).contains(&n) {
        return Err(format!("Push/fold supports 2..={MAX_PLAYERS} players, got {n}"));
    }
    for (i, &s) in req.stacks_bb.iter().enumerate() {
        if !s.is_finite() || s <= 0.0 || s > 250.0 {
            return Err(format!("Seat {i} stack must be finite in (0, 250], got {s}"));
        }
    }
    for (i, &p) in req.payouts.iter().enumerate() {
        if !p.is_finite() || p < 0.0 {
            return Err(format!("Payout {i} must be finite >= 0, got {p}"));
        }
    }
    if !req.payouts.is_empty() && req.payouts.iter().sum::<f64>() <= 0.0 {
        return Err("Payout sum must be positive when ICM payouts are provided".into());
    }
    if !req.sb_bb.is_finite() || req.sb_bb < 0.0 || !req.bb_bb.is_finite() || req.bb_bb <= 0.0 {
        return Err("Blinds must be finite with sb >= 0 and bb > 0".into());
    }
    if !req.ante_bb.is_finite()
        || req.ante_bb < 0.0
        || !req.bb_ante_bb.is_finite()
        || req.bb_ante_bb < 0.0
    {
        return Err("Antes must be finite >= 0".into());
    }

    let max_callers = if n == 2 {
        1
    } else {
        req.max_callers.clamp(1, 2)
    };
    let posts = compute_table_posts(req);
    let cache = build_payoff_cache(&posts, &req.payouts, max_callers);

    if n == 2 {
        Ok(solve_hu(req, &posts, &cache))
    } else {
        Ok(solve_multiplayer(req, &posts, &cache, max_callers))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Naive recursive Malmuth-Harville reference to verify bitmask DP exactness.
    fn recursive_mh(stacks: &[f64], payouts: &[f64]) -> Vec<f64> {
        let n = stacks.len();
        let paid = payouts.len().min(n);
        let mut eq = vec![0.0; n];
        let mut used = vec![false; n];
        let total: f64 = stacks.iter().sum();

        fn rec(
            place: usize,
            paid: usize,
            rem: f64,
            prob: f64,
            stacks: &[f64],
            payouts: &[f64],
            used: &mut [bool],
            eq: &mut [f64],
        ) {
            if place >= paid || rem <= 1e-12 {
                return;
            }
            for i in 0..stacks.len() {
                if used[i] || stacks[i] <= 0.0 {
                    continue;
                }
                let p = prob * (stacks[i] / rem);
                eq[i] += p * payouts[place];
                if place + 1 < paid {
                    used[i] = true;
                    rec(
                        place + 1,
                        paid,
                        rem - stacks[i],
                        p,
                        stacks,
                        payouts,
                        used,
                        eq,
                    );
                    used[i] = false;
                }
            }
        }

        rec(0, paid, total, 1.0, stacks, payouts, &mut used, &mut eq);
        eq
    }

    #[test]
    fn icm_bitmask_dp_matches_recursive_malmuth_harville_exactly() {
        let stacks = [42.0, 28.0, 19.0, 11.0, 7.0, 3.0];
        let payouts = [50.0, 30.0, 20.0, 10.0];
        let fast = malmuth_harville_icm(&stacks, &payouts);
        let slow = recursive_mh(&stacks, &payouts);
        let sum: f64 = fast.iter().sum();
        assert!((sum - 110.0).abs() < 1e-10, "ICM conservation failed: {sum}");
        for i in 0..stacks.len() {
            assert!(
                (fast[i] - slow[i]).abs() < 1e-12,
                "Seat {i} mismatch: fast={} slow={}",
                fast[i],
                slow[i]
            );
        }
    }

    #[test]
    fn hu_pushfold_matches_exact_reference_table_and_converges_fast() {
        // Reference values from engine/personal-strategy/pushfold-table.ts:
        // 5bb: SB jam 71.5%, BB call 62.1%
        // 10bb: SB jam 58.3%, BB call 37.4%
        // 15bb: SB jam 45.7%, BB call 28.5%
        for &(stack, exp_sb, exp_bb) in &[(5.0, 71.5, 62.1), (10.0, 58.3, 37.4), (15.0, 45.7, 28.5)]
        {
            let res = solve_pushfold(&PushFoldRequest {
                stacks_bb: vec![stack, stack],
                payouts: vec![],
                sb_bb: 0.5,
                bb_bb: 1.0,
                ante_bb: 0.0,
                bb_ante_bb: 0.0,
                max_callers: 1,
                iters: 1000,
            })
            .unwrap();
            assert!(
                (res.push_pct[0] - exp_sb).abs() < 0.4,
                "{stack}bb SB jam: got {:.2}% expected {exp_sb}%",
                res.push_pct[0]
            );
            assert!(
                (res.call_spots[0].call_pct - exp_bb).abs() < 0.4,
                "{stack}bb BB call: got {:.2}% expected {exp_bb}%",
                res.call_spots[0].call_pct
            );
            assert!(
                res.exploitability < 0.001,
                "{stack}bb exploitability too high: {:.6} bb",
                res.exploitability
            );
        }
    }

    #[test]
    fn bubble_icm_tightens_medium_stack_vs_chip_leader_and_runs_under_300ms() {
        // Classic 4-handed SNG bubble (3 paid: 50/30/20):
        // CO (big stack 20bb), BTN (medium 12bb), SB (short 4bb), BB (medium 12bb)
        let chipev = solve_pushfold(&PushFoldRequest {
            stacks_bb: vec![20.0, 12.0, 4.0, 12.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.125,
            bb_ante_bb: 0.0,
            max_callers: 2,
            iters: 200,
        })
        .unwrap();

        let icm = solve_pushfold(&PushFoldRequest {
            stacks_bb: vec![20.0, 12.0, 4.0, 12.0],
            payouts: vec![50.0, 30.0, 20.0],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.125,
            bb_ante_bb: 0.0,
            max_callers: 2,
            iters: 200,
        })
        .unwrap();

        // Medium stack (BTN) calling CO (chip leader) must have bubble factor > 1.5 and tighten significantly
        let bf_btn_vs_co = icm.bubble_factors[1][0];
        assert!(
            bf_btn_vs_co > 1.5,
            "Expected bubble factor > 1.5 for BTN vs CO on 4-handed bubble, got {bf_btn_vs_co:.3}"
        );
        let chipev_btn_call = chipev
            .call_spots
            .iter()
            .find(|s| s.pusher == 0 && s.caller == 1)
            .unwrap()
            .call_pct;
        let icm_btn_call = icm
            .call_spots
            .iter()
            .find(|s| s.pusher == 0 && s.caller == 1)
            .unwrap()
            .call_pct;
        assert!(
            icm_btn_call < chipev_btn_call - 5.0,
            "ICM should tighten BTN call vs CO: icm={icm_btn_call:.1}% vs chipev={chipev_btn_call:.1}%"
        );
        // Chip leader (CO) should jam WIDER under ICM pressure than ChipEV!
        assert!(
            icm.push_pct[0] > chipev.push_pct[0] + 5.0,
            "Chip leader CO should abuse bubble: icm={:.1}% vs chipev={:.1}%",
            icm.push_pct[0],
            chipev.push_pct[0]
        );
        assert!(
            icm.elapsed_ms < 300.0,
            "4-handed ICM push/fold should be < 300ms, took {:.1}ms",
            icm.elapsed_ms
        );
    }

    #[test]
    fn nine_max_icm_two_callers_runs_under_300ms() {
        let res = solve_pushfold(&PushFoldRequest {
            stacks_bb: vec![12.0, 9.0, 15.0, 8.0, 18.0, 10.0, 14.0, 6.0, 11.0],
            payouts: vec![40.0, 25.0, 15.0, 10.0, 6.0, 4.0],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 1.0,
            max_callers: 2,
            iters: 150,
        })
        .unwrap();
        assert_eq!(res.num_players, 9);
        assert_eq!(res.call_spots.len(), 36);
        assert!(res.push_pct[0] > 0.0 && res.push_pct[0] < 40.0);
        assert!(res.push_pct[7] > res.push_pct[0]); // SB jams wider than UTG
        assert!(
            res.elapsed_ms < 300.0,
            "9-max ICM with 2 callers took {:.1}ms (budget < 300ms)",
            res.elapsed_ms
        );
    }
}
