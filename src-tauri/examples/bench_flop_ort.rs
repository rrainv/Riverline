//! Ship-gate Rust Flop Benchmark Harness (`flop.rs` + `ort` ONNX Runtime).
//! Runs the EXACT desktop code path (`FlopNeuralSolverCore` + `TractTurnOracle` backed by `ort`)
//! on the 18 `GOLDEN_FLOPS` specs (including short-SPR all-in flops, two-tone, monotone, rainbow,
//! and paired textures) and writes the locked strategy file for `golden_flop --lock-strategy`.
//!
//! Ship-gate pass criteria (`docs/SOLVER_PLAN.md` (history: `docs/archive/solver/SOLVER_MASTER_PLAN_V2.md`), `docs/DECISIONS.md` AF-6):
//!   - Median 3-street best-response regret <= 1.0% pot
//!   - Worst-case regret <= 3.0% pot
//!   - Average EV lost on a top-action miss < 0.3% pot
//!   - Turn-collapse ON vs OFF strategy delta checked on two-tone & monotone flops
//!
//! Usage:
//!   cargo run --release --manifest-path src-tauri/Cargo.toml --example bench_flop_ort -- \
//!     --model models/C_student_1536x6_int8.onnx --flop 0 --iters 150 --leaf-tol 0.0 \
//!     --out data/golden_flops/ort_flop0_strat.txt

use riverline_desktop_lib::onnx_slot::TractTurnOracle;
use riverline_solver::flop::{FlopNeuralSolverCore, TrainedBox};
use riverline_solver::turn::{build_street_tree_min_spr, GOLDEN_V2_MIN_LEAF_SPR};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;
use std::time::Instant;

struct GoldenFlopSpec {
    name: &'static str,
    board: [&'static str; 3],
    pot_bb: f64,
    eff_stack_bb: f64,
}

const GOLDEN_FLOPS: &[GoldenFlopSpec] = &[
    GoldenFlopSpec { name: "dry_a72r",         board: ["As", "7d", "2c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "wet_jt7tt",        board: ["Js", "Ts", "7d"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "paired_kk4r",      board: ["Ks", "Kd", "4c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "mono_q83h",        board: ["Qh", "8h", "3h"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "low_876r",         board: ["8s", "7d", "6c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "broadway_kq9tt",   board: ["Ks", "Qs", "9c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "mid_952tt",        board: ["9h", "5h", "2c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "paired_tt3r",      board: ["Ts", "Td", "3c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "short_a72r_spr1",  board: ["As", "7d", "2c"], pot_bb: 18.0, eff_stack_bb: 18.0 },
    GoldenFlopSpec { name: "short_jt7tt_spr1", board: ["Js", "Ts", "7d"], pot_bb: 18.0, eff_stack_bb: 18.0 },
    GoldenFlopSpec { name: "ace_ak5r",       board: ["Ad", "Kc", "5s"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "mono_c_j73",     board: ["Jc", "7c", "3c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "low_wet_654tt",  board: ["6s", "5s", "4h"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "paired_aa9tt",   board: ["As", "Ah", "9h"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "low_pair_442r",  board: ["4s", "4d", "2c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "trips_888",      board: ["8s", "8d", "8c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "deep_k72r_spr9", board: ["Kh", "7c", "2d"], pot_bb: 10.0, eff_stack_bb: 90.0 },
    GoldenFlopSpec { name: "deep_qj9tt_spr9",board: ["Qc", "Jd", "9d"], pot_bb: 10.0, eff_stack_bb: 90.0 },
];

fn parse_card(s: &str) -> u8 {
    let b = s.as_bytes();
    let rank: u8 = match b[0] {
        b'2' => 0, b'3' => 1, b'4' => 2, b'5' => 3, b'6' => 4,
        b'7' => 5, b'8' => 6, b'9' => 7, b'T' => 8, b'J' => 9,
        b'Q' => 10, b'K' => 11, b'A' => 12,
        _ => panic!("bad rank in {s}"),
    };
    let suit: u8 = match b[1] {
        b'c' => 0, b'd' => 1, b'h' => 2, b's' => 3,
        _ => panic!("bad suit in {s}"),
    };
    rank * 4 + suit
}

/// Timing-only wide ranges (about `oop_pct` and `ip_pct` percent of all combos, ranked by a crude
/// strength score). Not a calibrated range; it exists to measure how solve time scales with range width.
fn build_wide_ranges(board: [u8; 3], oop_pct: f64, ip_pct: f64) -> (Vec<u8>, Vec<u8>, Vec<f64>, Vec<f64>) {
    let mut blocked = [false; 52];
    for &b in &board {
        blocked[b as usize] = true;
    }
    let mut combos: Vec<(u8, u8, f64)> = Vec::new();
    for c0 in 0..52u8 {
        if blocked[c0 as usize] {
            continue;
        }
        for c1 in (c0 + 1)..52u8 {
            if blocked[c1 as usize] {
                continue;
            }
            let (r0, r1) = (c0 / 4, c1 / 4);
            let (hi, lo) = (r0.max(r1) as f64, r0.min(r1) as f64);
            let mut score = hi * 3.0 + lo * 1.5;
            if r0 == r1 {
                score += 20.0 + hi * 2.0;
            }
            if c0 % 4 == c1 % 4 {
                score += 6.0;
            }
            if (hi - lo) <= 2.0 && r0 != r1 {
                score += 3.0;
            }
            combos.push((c0, c1, score));
        }
    }
    combos.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap());
    let n = combos.len() as f64;
    let oop_n = (n * oop_pct / 100.0).round() as usize;
    let ip_n = (n * ip_pct / 100.0).round() as usize;
    let mut c0s = Vec::new();
    let mut c1s = Vec::new();
    let mut oop_w = Vec::new();
    let mut ip_w = Vec::new();
    for (rank, (c0, c1, _)) in combos.iter().enumerate() {
        let in_oop = rank < oop_n;
        let in_ip = rank < ip_n;
        if !in_oop && !in_ip {
            continue;
        }
        c0s.push(*c0);
        c1s.push(*c1);
        oop_w.push(if in_oop { 1.0 } else { 0.0 });
        ip_w.push(if in_ip { 1.0 } else { 0.0 });
    }
    let (os, is): (f64, f64) = (oop_w.iter().sum(), ip_w.iter().sum());
    for v in &mut oop_w {
        *v /= os;
    }
    for v in &mut ip_w {
        *v /= is;
    }
    (c0s, c1s, oop_w, ip_w)
}

/// Exact mirror of `crates/riverline-solver/examples/golden_flop.rs::build_compact_ranges`.
fn build_compact_ranges(board: [u8; 3]) -> (Vec<u8>, Vec<u8>, Vec<f64>, Vec<f64>) {
    let mut blocked = [false; 52];
    for &b in &board {
        blocked[b as usize] = true;
    }
    let mut c0s = Vec::new();
    let mut c1s = Vec::new();
    let mut oop_w = Vec::new();
    let mut ip_w = Vec::new();

    for c0 in 0..52u8 {
        if blocked[c0 as usize] {
            continue;
        }
        for c1 in (c0 + 1)..52u8 {
            if blocked[c1 as usize] {
                continue;
            }
            let r0 = c0 / 4;
            let r1 = c1 / 4;
            let hi = r0.max(r1);
            let lo = r0.min(r1);
            let suited = (c0 % 4) == (c1 % 4);
            let pair = r0 == r1;

            let in_oop = (pair && hi >= 5)
                || (suited && hi == 12 && (lo >= 8 || lo == 3 || lo == 2))
                || (suited && hi >= 8 && lo >= 7)
                || (suited && hi == lo + 1 && hi >= 6)
                || (!suited && hi == 12 && lo >= 10);

            let in_ip = (pair && hi >= 4 && hi <= 10)
                || (suited && hi == 12 && lo >= 8 && lo <= 10)
                || (suited && hi == 11 && lo >= 8)
                || (suited && hi == 10 && lo >= 8)
                || (suited && hi == lo + 1 && hi >= 5 && hi <= 9)
                || (!suited && hi == 12 && lo == 10)
                || (!suited && hi == 11 && lo == 10);

            if in_oop || in_ip {
                c0s.push(c0);
                c1s.push(c1);
                oop_w.push(if in_oop { 1.0 } else { 0.0 });
                ip_w.push(if in_ip { 1.0 } else { 0.0 });
            }
        }
    }
    let oop_sum: f64 = oop_w.iter().sum();
    let ip_sum: f64 = ip_w.iter().sum();
    for v in &mut oop_w {
        *v /= oop_sum;
    }
    for v in &mut ip_w {
        *v /= ip_sum;
    }
    (c0s, c1s, oop_w, ip_w)
}

fn abstraction_params(name: &str) -> (&'static [f64], &'static [f64], usize) {
    match name {
        "golden_v1" => (&[0.66], &[1.0], 1),
        "golden_v2" => (&[0.33, 0.75, 1.25], &[1.0], 1),
        other => {
            eprintln!("Unknown --abstraction '{other}' (expected golden_v1 or golden_v2)");
            std::process::exit(1);
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut model_path = String::new();
    let mut hex_key: Option<String> = None;
    let mut flop_idx: usize = 0;
    let mut iters: u32 = 150;
    let mut leaf_tol = riverline_solver::flop::LEAF_REFRESH_TOLERANCE;
    let mut disable_collapse = false;
    let mut wide_pcts: Option<(f64, f64)> = None;
    let mut out_path: Option<String> = None;
    let mut values_out: Option<String> = None;
    let mut abstraction = String::from("golden_v1");

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--model" => {
                i += 1;
                model_path = args[i].clone();
            }
            "--key" => {
                i += 1;
                hex_key = Some(args[i].clone());
            }
            "--flop" => {
                i += 1;
                flop_idx = args[i].parse().expect("bad --flop");
            }
            "--iters" => {
                i += 1;
                iters = args[i].parse().expect("bad --iters");
            }
            "--leaf-tol" => {
                i += 1;
                leaf_tol = args[i].parse().expect("bad --leaf-tol");
            }
            "--abstraction" => {
                i += 1;
                abstraction = args[i].clone();
            }
            "--disable-collapse" => {
                disable_collapse = true;
            }
            "--wide" => {
                // --wide OOP_PCT,IP_PCT: timing only, ranges are not calibrated.
                i += 1;
                let parts: Vec<f64> = args[i].split(',').map(|v| v.parse().expect("bad --wide")).collect();
                wide_pcts = Some((parts[0], parts[1]));
            }
            "--out" => {
                i += 1;
                out_path = Some(args[i].clone());
            }
            "--values-out" => {
                // What each action is worth on the finished strategy, same layout as --out.
                i += 1;
                values_out = Some(args[i].clone());
            }
            other => {
                eprintln!("Unknown flag: {other}");
                std::process::exit(1);
            }
        }
        i += 1;
    }

    if model_path.is_empty() {
        eprintln!("Usage: bench_flop_ort --model <path.onnx|.rlm> [--flop 0..17] [--iters 150] [--leaf-tol 0.0] [--abstraction golden_v1|golden_v2] [--disable-collapse] [--out strat.txt]");
        std::process::exit(1);
    }
    let (bet_pcts, raise_pcts, raise_cap) = abstraction_params(&abstraction);
    let spec = &GOLDEN_FLOPS[flop_idx];
    let board = [
        parse_card(spec.board[0]),
        parse_card(spec.board[1]),
        parse_card(spec.board[2]),
    ];

    let t_load = Instant::now();
    let oracle = TractTurnOracle::from_path(Path::new(&model_path), hex_key.as_deref())
        .expect("failed to load ONNX/RLM model via ORT");
    let load_ms = t_load.elapsed().as_secs_f64() * 1000.0;

    if let Some(meta) = oracle.metadata() {
        if meta.abstraction != abstraction {
            eprintln!(
                "Model metadata abstraction '{}' does not match --abstraction '{}'",
                meta.abstraction, abstraction
            );
            std::process::exit(1);
        }
    }

    let (fc0, fc1, oop_p, ip_p) = match wide_pcts {
        Some((o, p)) => build_wide_ranges(board, o, p),
        None => build_compact_ranges(board),
    };
    let range_combos = fc0.len();
    let min_leaf_spr = if abstraction == "golden_v2" { GOLDEN_V2_MIN_LEAF_SPR } else { 0.0 };
    let nodes = build_street_tree_min_spr(spec.pot_bb, spec.eff_stack_bb, bet_pcts, raise_pcts, raise_cap, true, min_leaf_spr);
    let node_count = nodes.len();
    let mut core = FlopNeuralSolverCore::new(
        board,
        spec.pot_bb,
        spec.eff_stack_bb,
        0.0,
        0.0,
        fc0,
        fc1,
        oop_p,
        ip_p,
        nodes,
    );
    core.set_leaf_refresh_tolerance(leaf_tol);
    if let Some(meta) = oracle.metadata() {
        core.set_trained_box(Some(TrainedBox {
            pot_min: meta.trained_pot_min,
            pot_max: meta.trained_pot_max,
            spr_min: meta.trained_spr_min,
            spr_max: meta.trained_spr_max,
        }));
        core.set_rake_supported(!meta.rake_free);
        core.set_ood_threshold(meta.ood_threshold);
    }
    if disable_collapse {
        core.disable_turn_collapse();
    }

    let t_solve = Instant::now();
    core.step_iterations(iters, &oracle)
        .expect("FlopNeuralSolverCore::step_iterations failed");
    let solve_ms = t_solve.elapsed().as_secs_f64() * 1000.0;

    let (ev_oop, ev_ip) = core.root_ev_bb().unwrap_or((f64::NAN, f64::NAN));
    let eq_oop = core.range_equity_oop();
    let st = &core.stats;
    let ood_rate = if st.oracle_rows > 0 {
        (st.ood_rows_over_threshold as f64) / (st.oracle_rows as f64)
    } else {
        0.0
    };
    println!(
        "bench_flop_ort | flop={flop_idx} R={range_combos} nodes={node_count} ({}) abstraction={abstraction} pot={} eff={} | load={load_ms:.1}ms solve={solve_ms:.1}ms ({:.2}ms/iter) | unique_turns={} calls={} rows={} cache_hits={} oob={} max_ood={:.2} ood_rate={:.3} sym_fallbacks={} ev_oop={ev_oop:.4} ev_ip={ev_ip:.4} eq_oop={eq_oop:.4}",
        spec.name,
        spec.pot_bb,
        spec.eff_stack_bb,
        solve_ms / (iters.max(1) as f64),
        core.unique_turn_count(),
        st.oracle_calls,
        st.oracle_rows,
        st.cache_hits,
        st.out_of_box_refreshes,
        st.max_ood,
        ood_rate,
        st.symmetry_fallbacks,
    );

    if let Some(path) = values_out {
        let t = Instant::now();
        core.evaluate_average(&oracle).expect("evaluate_average failed");
        println!("action values in {:.0} ms", t.elapsed().as_secs_f64() * 1000.0);
        let mut w = BufWriter::new(File::create(&path).expect("create values file"));
        for nid in 0..core.nodes.len() {
            if let Some(values) = core.action_values_for_node(nid) {
                write!(w, "{nid}").unwrap();
                for v in values {
                    write!(w, " {v:.5}").unwrap();
                }
                writeln!(w).unwrap();
            }
        }
        println!("wrote action values -> {path}");
    }

    if let Some(path) = out_path {
        if let Some(parent) = Path::new(&path).parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).expect("create out dir");
            }
        }
        let mut w = BufWriter::new(File::create(&path).expect("create strat file"));
        writeln!(w, "# bench_flop_ort flop={} ({}) abstraction={} model={} iters={} leaf_tol={} collapse={}",
            flop_idx, spec.name, abstraction, model_path, iters, leaf_tol, !disable_collapse
        ).unwrap();
        for (nid, node) in core.nodes.iter().enumerate() {
            if node.is_terminal {
                continue;
            }
            let avg = core.avg_strategy_for_node(nid);
            write!(w, "{nid}").unwrap();
            for v in avg {
                write!(w, " {v:.6}").unwrap();
            }
            writeln!(w).unwrap();
        }
        w.flush().unwrap();
        println!("wrote strategy -> {path}");
    }
}
