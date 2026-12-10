//! Zero-dependency multi-threaded Turn->River DCFR dataset shard generator (`RTSD` v1).
//!
//! Usage (Desktop Ryzen 7 5700X):
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example datagen -- \
//!     --out data/turn_train_shard0.rtsd --spots 50000 --iters 200 --threads 14 --seed-offset 0 --abstraction golden_v1
//!
//! Held-out 400-iter all-48-river evaluation set:
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example datagen -- \
//!     --out data/turn_val_400it.rtsd --spots 2000 --iters 400 --threads 14 --seed-offset 9000000 --abstraction golden_v1

use riverline_solver::eval::evaluate_seven_codes;
use riverline_solver::river::RiverNodeFlat;
use riverline_solver::turn::{build_street_tree, RiverBranchSpec, TurnSolverCore};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

const NUM_COMBOS: usize = 1326;
const RECORD_BYTES: u32 = (4 + 4 + 20 + 4 * NUM_COMBOS * 4) as u32; // 21,244 bytes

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
fn sample_realistic_range(
    rng: &mut SplitMix64,
    board: [u8; 4],
    card0: &[u8],
    card1: &[u8],
    distort_nodelock: bool,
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

    let mode = if distort_nodelock { rng.next_usize(3) } else { 99 };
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
}

fn solve_single_turn_spot(
    spot_idx: usize,
    base_seed: u64,
    iters: u32,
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

    // 50% realistic flop-filtered, 30% DeepStack recursive, 20% node-lock distorted
    let bucket = spot_idx % 10;
    let range_kind: u8 = if bucket < 5 { 0 } else if bucket < 8 { 1 } else { 2 };
    let (oop_prior, ip_prior) = match range_kind {
        0 => (
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false),
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, false),
        ),
        1 => (
            sample_recursive_range(&mut rng, r_turn),
            sample_recursive_range(&mut rng, r_turn),
        ),
        _ => (
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, true),
            sample_realistic_range(&mut rng, board, &turn_card0, &turn_card1, true),
        ),
    };

    // Sample pot & log-uniform SPR across [0.35, 10.0] (covers 4BP/3BP/MTT short turns + deep SRP turns)
    // Pure zero-sum (rake = 0) for V1 Vertical Slice so outer zero-sum layer is 100% exact.
    let pot_bb = (4.0 + rng.next_f64() * 36.0).round();
    let spr = 0.35 * (10.0f64 / 0.35).powf(rng.next_f64());
    let eff_stack_bb = ((pot_bb * spr) * 2.0).round() * 0.5;
    let (rake_pct, rake_cap_bb) = (0.0, 0.0);

    // Canonical bet abstraction matching Step 3 Golden Exact Flops
    let (bet_pcts, raise_pcts, raise_cap): (&[f64], &[f64], usize) = if abstraction_id == 2 {
        (&[0.33, 0.75], &[1.0], 1)
    } else {
        // golden_v1: 66% + All-in, raise_cap = 1
        (&[0.66], &[1.0], 1)
    };

    let turn_nodes = build_street_tree(pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, true);

    // Build all 48 exact river branches (`all_rivers`, C2-safe!)
    let mut branches = Vec::with_capacity(48);
    for river_card in 0..52u8 {
        if blocked[river_card as usize] { continue; }
        let mut entries: Vec<(u64, usize, u8, u8)> = Vec::with_capacity(1035);
        for t_idx in 0..r_turn {
            let c0 = turn_card0[t_idx];
            let c1 = turn_card1[t_idx];
            if c0 == river_card || c1 == river_card { continue; }
            let sc = evaluate_seven_codes([c0, c1, board[0], board[1], board[2], board[3], river_card]);
            entries.push((sc, t_idx, c0, c1));
        }
        entries.sort_unstable_by_key(|e| e.0);
        let rb = entries.len();
        let mut b_c0 = Vec::with_capacity(rb);
        let mut b_c1 = Vec::with_capacity(rb);
        let mut b_map = Vec::with_capacity(rb);
        let mut starts = Vec::new();
        let mut ends = Vec::new();
        for &(_, t_idx, c0, c1) in &entries {
            b_c0.push(c0);
            b_c1.push(c1);
            b_map.push(t_idx);
        }
        let mut cur = 0;
        while cur < rb {
            let mut end = cur + 1;
            while end < rb && entries[end].0 == entries[cur].0 {
                end += 1;
            }
            starts.push(cur);
            ends.push(end);
            cur = end;
        }
        branches.push(RiverBranchSpec {
            weight: 1.0,
            card0: b_c0,
            card1: b_c1,
            river_to_turn_idx: b_map,
            bucket_starts: starts,
            bucket_ends: ends,
        });
    }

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
    core.step_iterations(iters);
    let (oop_ev_bb, ip_ev_bb, expl_bb) = core.compute_root_evs_and_exploitability();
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

    SpotRecord { bytes, expl_pct_pot }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut out_path = String::from("data/turn_shard0.rtsd");
    let mut spots: usize = 100;
    let mut iters: u32 = 200;
    let mut threads: usize = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    let mut seed_offset: usize = 0;
    let mut abstraction_name = String::from("golden_v1");

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--out" => { i += 1; out_path = args[i].clone(); }
            "--spots" => { i += 1; spots = args[i].parse().expect("invalid --spots"); }
            "--iters" => { i += 1; iters = args[i].parse().expect("invalid --iters"); }
            "--threads" => { i += 1; threads = args[i].parse().expect("invalid --threads"); }
            "--seed-offset" => { i += 1; seed_offset = args[i].parse().expect("invalid --seed-offset"); }
            "--abstraction" => { i += 1; abstraction_name = args[i].clone(); }
            other => {
                eprintln!("Unknown flag: {other}");
                std::process::exit(1);
            }
        }
        i += 1;
    }

    let abstraction_id: u32 = match abstraction_name.as_str() {
        "golden_v1" => 1,
        "rich_v1" => 2,
        other => {
            eprintln!("Unknown --abstraction '{other}' (expected golden_v1 or rich_v1)");
            std::process::exit(1);
        }
    };

    if let Some(parent) = Path::new(&out_path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).expect("failed to create output dir");
        }
    }

    let file = File::create(&out_path).expect("failed to create shard file");
    let mut writer = BufWriter::with_capacity(4 * 1024 * 1024, file);
    // Write 32-byte RTSD v1 header
    writer.write_all(b"RTSD").unwrap();
    writer.write_all(&1u32.to_le_bytes()).unwrap();
    writer.write_all(&abstraction_id.to_le_bytes()).unwrap();
    writer.write_all(&(spots as u32).to_le_bytes()).unwrap();
    writer.write_all(&iters.to_le_bytes()).unwrap();
    writer.write_all(&RECORD_BYTES.to_le_bytes()).unwrap();
    writer.write_all(&[0u8; 8]).unwrap();

    println!(
        "riverline-datagen: out={} spots={} iters={} threads={} seed_offset={} abstraction={} ({})",
        out_path, spots, iters, threads, seed_offset, abstraction_name, abstraction_id
    );

    let writer_mx = Mutex::new((writer, 0usize, 0.0f64));
    let next_idx = AtomicUsize::new(0);
    let base_seed: u64 = 0x5249_5645_524c_494eu64; // "RIVERLIN"
    let t0 = Instant::now();

    std::thread::scope(|s| {
        for _ in 0..threads.max(1) {
            s.spawn(|| {
                loop {
                    let local_i = next_idx.fetch_add(1, Ordering::Relaxed);
                    if local_i >= spots {
                        break;
                    }
                    let rec = solve_single_turn_spot(
                        seed_offset + local_i,
                        base_seed,
                        iters,
                        abstraction_id,
                    );
                    let mut guard = writer_mx.lock().unwrap();
                    guard.0.write_all(&rec.bytes).expect("write failed");
                    guard.1 += 1;
                    guard.2 += rec.expl_pct_pot;
                    let done = guard.1;
                    if done % 25 == 0 || done == spots {
                        let el = t0.elapsed().as_secs_f64().max(1e-6);
                        let rate = (done as f64) / el;
                        let eta_min = ((spots - done) as f64) / rate / 60.0;
                        let mean_expl = guard.2 / (done as f64);
                        println!(
                            "[{done}/{spots}] {rate:.2} spots/s | mean_expl={mean_expl:.3}% pot | elapsed={el:.1}s | ETA={eta_min:.1}m"
                        );
                    }
                }
            });
        }
    });

    let mut guard = writer_mx.into_inner().unwrap();
    guard.0.flush().unwrap();
    let el = t0.elapsed().as_secs_f64();
    let mean_expl = if spots > 0 { guard.2 / (spots as f64) } else { 0.0 };
    println!(
        "DONE: wrote {} spots to {} in {:.1}s ({:.2} spots/s, mean_expl={:.3}% pot)",
        spots,
        out_path,
        el,
        (spots as f64) / el.max(1e-6),
        mean_expl
    );
}
