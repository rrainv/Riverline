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
use riverline_solver::turn::{build_canonical_river_branches, build_street_tree, TurnSolverCore};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

const NUM_COMBOS: usize = 1326;
const RECORD_BYTES: u32 = (4 + 4 + 20 + 4 * NUM_COMBOS * 4) as u32; // 21,244 bytes
/// Solver/averaging version stored in RTSD reserved header bytes [24..28].
/// 0/1 = legacy pre-F5 averaging; 2 = post-F5 true DCFR (`t^gamma`) averaging.
const SOLVER_VERSION: u32 = 2;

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
    let mut weights = vec![0.0f64; n];
    let mut sum = 0.0;
    for i in 0..n {
        let delta = scores[i] - cutoff;
        let mut w = if delta >= 0.0 {
            1.0 / (1.0 + (-delta * 0.45).exp())
        } else if delta > -3.0 && rng.next_f64() < 0.2 {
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
}

/// Per-run generation settings. Defaults reproduce the original `golden_v1` datasets exactly.
#[derive(Clone, Copy)]
struct GenCfg {
    iters: u32,
    /// Stop early once root exploitability (% pot) is at or below this; 0 disables adaptive stopping.
    target_expl: f64,
    spr_min: f64,
    spr_max: f64,
    pot_min: f64,
    pot_max: f64,
    /// 0 = rake-free (original datasets); 1 = cash-game rake menu (see `sample_rake`).
    rake_mode: u8,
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
    let board = sample_turn_board(&mut rng);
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

    // 50% realistic flop-filtered (with positional capped-vs-uncapped asymmetry on 60% of them),
    // 30% DeepStack recursive, 20% node-lock distorted.
    let bucket = spot_idx % 10;
    let range_kind: u8 = if bucket < 5 { 0 } else if bucket < 8 { 1 } else { 2 };
    let (oop_prior, ip_prior) = match range_kind {
        0 => match bucket {
            // OOP check-called flop (capped) vs IP c-bettor (polarized/uncapped)
            0 | 1 => (
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, Some(0)),
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, Some(1)),
            ),
            // IP called flop probe/check-raise (capped) vs OOP uncapped
            2 => (
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, None),
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, Some(0)),
            ),
            // Balanced realistic ranges
            _ => (
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, None),
                sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false, None),
            ),
        },
        1 => (
            sample_recursive_range(&mut rng, r_turn),
            sample_recursive_range(&mut rng, r_turn),
        ),
        _ => (
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, true, None),
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, true, None),
        ),
    };

    // Sample pot & log-uniform SPR across [0.35, 10.0] (covers 4BP/3BP/MTT short turns + deep SRP turns)
    // Rake comes from a separate RNG stream (rake mode 0 reproduces the original rake-free data).
    let pot_bb = (cfg.pot_min + rng.next_f64() * (cfg.pot_max - cfg.pot_min)).round();
    let spr = cfg.spr_min * (cfg.spr_max / cfg.spr_min).powf(rng.next_f64());
    let eff_stack_bb = ((pot_bb * spr) * 2.0).round() * 0.5;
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
    let branches = build_canonical_river_branches(
        board,
        &turn_card0,
        &turn_card1,
        &oop_prior,
        &ip_prior,
    );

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

    let mut core = TurnSolverCore::new(
        pot_bb,
        rake_pct,
        rake_cap_bb,
        1.5,
        0.0,
        2.0,
        turn_card0,
        turn_card1,
        oop_prior.clone(),
        ip_prior.clone(),
        turn_nodes,
        branches,
        tmpl,
    );
    let mut iters_used = 0u32;
    let (oop_ev_bb, ip_ev_bb, expl_bb) = if cfg.target_expl > 0.0 {
        loop {
            let step = ADAPT_CHUNK.min(cfg.iters - iters_used);
            core.step_iterations(step);
            iters_used += step;
            let (o, i, e) = core.compute_root_evs_and_exploitability();
            let pct = if pot_bb > 0.0 { (e / pot_bb) * 100.0 } else { 0.0 };
            if iters_used >= cfg.iters || (iters_used >= ADAPT_MIN_ITERS && pct <= cfg.target_expl) {
                break (o, i, e);
            }
        }
    } else {
        core.step_iterations(cfg.iters);
        iters_used = cfg.iters;
        core.compute_root_evs_and_exploitability()
    };
    let expl_pct_pot = if pot_bb > 0.0 { (expl_bb / pot_bb) * 100.0 } else { 0.0 };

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

    SpotRecord { bytes, expl_pct_pot, iters_used }
}

fn header_bytes(abstraction_id: u32, spots: u32, iters: u32) -> [u8; 32] {
    let mut h = [0u8; 32];
    h[0..4].copy_from_slice(b"RTSD");
    h[4..8].copy_from_slice(&1u32.to_le_bytes());
    h[8..12].copy_from_slice(&abstraction_id.to_le_bytes());
    h[12..16].copy_from_slice(&spots.to_le_bytes());
    h[16..20].copy_from_slice(&iters.to_le_bytes());
    h[20..24].copy_from_slice(&RECORD_BYTES.to_le_bytes());
    h[24..28].copy_from_slice(&SOLVER_VERSION.to_le_bytes());
    h
}

/// True if `path` is a complete shard: valid header, matching solver version, and exact `spots` records.
fn shard_is_complete(path: &Path, abstraction_id: u32, spots: usize) -> bool {
    let Ok(meta) = fs::metadata(path) else { return false };
    if meta.len() != 32 + (spots as u64) * (RECORD_BYTES as u64) {
        return false;
    }
    let Ok(mut f) = File::open(path) else { return false };
    let mut h = [0u8; 32];
    use std::io::Read;
    if f.read_exact(&mut h).is_err() {
        return false;
    }
    &h[0..4] == b"RTSD"
        && u32::from_le_bytes([h[8], h[9], h[10], h[11]]) == abstraction_id
        && u32::from_le_bytes([h[12], h[13], h[14], h[15]]) as usize == spots
        && u32::from_le_bytes([h[24], h[25], h[26], h[27]]) == SOLVER_VERSION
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
    let cfg = GenCfg { iters, target_expl, spr_min, spr_max, pot_min, pot_max, rake_mode };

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
        writer.write_all(&header_bytes(abstraction_id, 0, iters)).unwrap();
        writer.flush().unwrap();
        let writer_mx = Mutex::new((writer, 0usize, 0.0f64, 0.0f64));
        let next_idx = AtomicUsize::new(0);
        std::thread::scope(|s| {
            for _ in 0..threads.max(1) {
                s.spawn(|| loop {
                    let local_i = next_idx.fetch_add(1, Ordering::Relaxed);
                    if local_i >= spots {
                        break;
                    }
                    let rec = solve_single_turn_spot(seed_offset + local_i, base_seed, cfg, abstraction_id);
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
            if shard_is_complete(Path::new(&final_path), abstraction_id, count) {
                total_done += count;
                println!("shard {k}/{n_shards}: complete (solver_v{SOLVER_VERSION}), skipping");
                continue;
            }
            let p_idx = pending.len();
            for local_i in 0..count {
                task_map.push((p_idx, local_i));
            }
            pending.push(PendingShard {
                k,
                lo,
                count,
                final_path,
                remaining: AtomicUsize::new(count),
                results: Mutex::new((0..count).map(|_| None).collect()),
            });
        }
        let next_task = AtomicUsize::new(0);
        let completed_spots = AtomicUsize::new(0);
        let stats_mx = Mutex::new((0usize, 0.0f64, 0.0f64)); // (measured, sum_expl, sum_iters)
        std::thread::scope(|s| {
            for _ in 0..threads.max(1) {
                s.spawn(|| loop {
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
                        w.write_all(&header_bytes(abstraction_id, sh.count as u32, iters)).unwrap();
                        let mut sh_expl = 0.0f64;
                        let mut sh_iters = 0.0f64;
                        let recs = std::mem::take(&mut *sh.results.lock().unwrap());
                        for r in recs.into_iter() {
                            let r = r.expect("missing spot result");
                            w.write_all(&r.bytes).unwrap();
                            sh_expl += r.expl_pct_pot;
                            sh_iters += r.iters_used as f64;
                        }
                        w.flush().unwrap();
                        drop(w);
                        fs::rename(&tmp_path, &sh.final_path).expect("rename shard");
                        let mut st = stats_mx.lock().unwrap();
                        st.0 += sh.count;
                        st.1 += sh_expl;
                        st.2 += sh_iters;
                        let el = t0.elapsed().as_secs_f64().max(1e-6);
                        println!(
                            "shard {}/{n_shards} written ({} spots) | {:.2} spots/s | mean_expl={:.3}% pot | elapsed={el:.1}s",
                            sh.k + 1,
                            sh.count,
                            (st.0 as f64) / el,
                            st.1 / (st.0.max(1) as f64),
                        );
                    }
                });
            }
        });
        let st = stats_mx.into_inner().unwrap();
        measured = st.0;
        sum_expl = st.1;
        sum_iters = st.2;
        total_done += measured;
    }

    let el = t0.elapsed().as_secs_f64();
    let n = measured.max(1) as f64;
    let git_commit = current_git_commit();
    println!(
        "DONE: {} spots in {:.1}s ({:.2} spots/s, mean_expl={:.3}% pot, mean_iters={:.0}, solver_v{SOLVER_VERSION}, git={git_commit})",
        total_done, el, (total_done as f64) / el.max(1e-6), sum_expl / n, sum_iters / n
    );
    let manifest = format!(
        "{{\n  \"tool\": \"riverline-datagen\",\n  \"format\": \"RTSD v1\",\n  \"solver_version\": {SOLVER_VERSION},\n  \"git_commit\": \"{git_commit}\",\n  \"abstraction\": \"{abstraction_name}\",\n  \"abstraction_id\": {abstraction_id},\n  \"spots\": {spots},\n  \"seed_offset\": {seed_offset},\n  \"max_iters\": {iters},\n  \"target_expl_pct_pot\": {target_expl},\n  \"spr_range\": [{spr_min}, {spr_max}],\n  \"pot_range_bb\": [{pot_min}, {pot_max}],\n  \"rake_mode\": \"{}\",\n  \"range_mix_pct\": {{\"realistic_asymmetric\": 30, \"realistic_balanced\": 20, \"recursive\": 30, \"nodelock\": 20}},\n  \"shard_size\": {shard_size},\n  \"mean_expl_pct_pot\": {:.4},\n  \"mean_iters_used\": {:.1},\n  \"elapsed_s\": {el:.1}\n}}\n",
        if rake_mode == 1 { "cash" } else { "none" },
        sum_expl / n, sum_iters / n
    );
    let _ = fs::write(format!("{}.manifest.json", out_path.strip_suffix(".rtsd").unwrap_or(&out_path)), manifest);
}
