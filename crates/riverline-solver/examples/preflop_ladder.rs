//! Solves the preflop ladder (table sizes x formats x stack depths) and writes the named spots of
//! every tree to one JSON file. Deterministic: same code and arguments give the same bytes.
//!
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example preflop_ladder -- \
//!     --out engine/personal-strategy/data/preflop-ladder-v1.json --sizes 2,3,6,8 --threads 6
//!
//! Optional: `--formats cash,cash_norake,tourney_bba`, `--depths 10,20,40,100`, `--iters 300`.

use riverline_solver::preflop::{solve_preflop, PreflopConfig, SpotExport};
use riverline_solver::pushfold::{default_seat_labels, HAND_CLASS_LABELS};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

#[derive(Clone)]
struct Job {
    n: usize,
    /// `cash` (5% rake, 2.5 bb cap), `cash_norake` or `tourney_bba` (big-blind ante, no rake).
    format: &'static str,
    stack: f64,
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// How strongly the hand itself changes realization (`hand_realization`). Chosen so the big blind's
/// defence is not absurdly wide; an assumption, not a measurement.
const REALIZATION_SPREAD: f64 = 2.0;

/// Sizes and realization by depth. The realization constants are the ones of the older tables
/// (`preflop-eqr.ts`); they are replaced by the closed-loop calibration (design step 2.4).
fn ladder_config(job: &Job, iterations: u32) -> PreflopConfig {
    let deep = job.stack >= 60.0;
    let mid = job.stack >= 30.0;
    PreflopConfig {
        n_players: job.n,
        stack_bb: job.stack,
        ante_bb: 0.0,
        bb_ante_bb: if job.format == "tourney_bba" { 1.0 } else { 0.0 },
        open_size_bb: if deep { 2.5 } else if mid { 2.2 } else { 2.0 },
        sb_open_size_bb: if deep { 3.0 } else if mid { 2.5 } else { 2.0 },
        hu_open_size_bb: if deep { 2.5 } else { 2.0 },
        three_bet_ip: 3.0,
        three_bet_oop: if deep { 4.0 } else { 3.8 },
        four_bet: 2.2,
        jam_max_stack_bb: 25.0,
        jam_only: false,
        allow_limp: false,
        rake_pct: if job.format == "cash" { 0.05 } else { 0.0 },
        rake_cap_bb: if job.format == "cash" { 2.5 } else { 0.0 },
        eqr_ip: if deep { 1.06 } else { 1.05 },
        eqr_oop: if deep { 0.88 } else { 0.90 },
        eqr_spread: REALIZATION_SPREAD,
        iterations,
    }
}

/// A solved tree as written to the output: its JSON text plus the numbers the summary needs.
struct Frag {
    text: String,
    exploitability: f64,
    seconds: f64,
}

struct Out {
    job: Job,
    cfg: PreflopConfig,
    nodes: usize,
    exploitability: f64,
    seconds: f64,
    spots: Vec<SpotExport>,
}

/// The JSON object for one solved tree.
fn fragment(o: &Out) -> String {
    let mut json = String::new();
    json.push_str(&format!(
        "{{\"tableSize\":{},\"format\":\"{}\",\"stackBb\":{},\"rakePct\":{},\"rakeCapBb\":{},\"bbAnteBb\":{},\"openBb\":{},\"sbOpenBb\":{},\"huOpenBb\":{},\"threeBetIpMult\":{},\"threeBetOopMult\":{},\"fourBetMult\":{},\"eqrIp\":{},\"eqrOop\":{},\"eqrSpread\":{},\"iterations\":{},\"nodes\":{},\"exploitabilityBb\":{},\"spots\":[",
        o.job.n, o.job.format, num(o.job.stack), num(o.cfg.rake_pct), num(o.cfg.rake_cap_bb),
        num(o.cfg.bb_ante_bb), num(o.cfg.open_size_bb), num(o.cfg.sb_open_size_bb), num(o.cfg.hu_open_size_bb),
        num(o.cfg.three_bet_ip), num(o.cfg.three_bet_oop), num(o.cfg.four_bet), num(o.cfg.eqr_ip), num(o.cfg.eqr_oop), num(o.cfg.eqr_spread),
        o.cfg.iterations, o.nodes, num(o.exploitability)
    ));
    for (si, s) in o.spots.iter().enumerate() {
        if si > 0 { json.push(','); }
        json.push_str(&format!(
            "{{\"kind\":\"{}\",\"history\":\"{}\",\"seat\":{},\"position\":\"{}\",\"raisers\":[{}],\"actions\":[{}],\"freq\":\"{}\"}}",
            s.kind, s.history, s.seat, s.position,
            s.raisers.iter().map(|r| format!("\"{r}\"")).collect::<Vec<_>>().join(","),
            s.actions.iter().map(|a| format!("\"{a}\"")).collect::<Vec<_>>().join(","),
            base64(&s.freq_u8)
        ));
    }
    json.push_str("]}");
    json
}

fn num(v: f64) -> String {
    let s = format!("{v:.6}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut out_path = String::from("engine/personal-strategy/data/preflop-ladder-v1.json");
    let mut sizes: Vec<usize> = vec![2, 3, 6, 8];
    let mut formats = vec!["cash".to_string(), "cash_norake".to_string(), "tourney_bba".to_string()];
    let mut depths: Vec<f64> = vec![10.0, 12.0, 15.0, 20.0, 25.0, 30.0, 40.0, 50.0, 60.0, 80.0, 100.0];
    // Deep stacks (150 and 200 bb) only for the smaller tables, where they matter and cost little.
    let mut deep_sizes: Vec<usize> = vec![2, 3, 6];
    let mut iters = 300u32;
    let mut threads = 4usize;
    // Each finished tree is written here at once, and trees already there are not solved again,
    // so an interrupted run loses at most the trees that were in progress.
    let mut cache_dir = String::new();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--out" => { i += 1; out_path = args[i].clone(); }
            "--sizes" => { i += 1; sizes = args[i].split(',').map(|v| v.parse().unwrap()).collect(); }
            "--formats" => { i += 1; formats = args[i].split(',').map(str::to_string).collect(); }
            "--depths" => { i += 1; depths = args[i].split(',').map(|v| v.parse().unwrap()).collect(); }
            "--deep-sizes" => { i += 1; deep_sizes = args[i].split(',').filter(|v| !v.is_empty()).map(|v| v.parse().unwrap()).collect(); }
            "--iters" => { i += 1; iters = args[i].parse().unwrap(); }
            "--cache-dir" => { i += 1; cache_dir = args[i].clone(); }
            "--threads" => { i += 1; threads = args[i].parse().unwrap(); }
            other => { eprintln!("unknown flag {other}"); std::process::exit(1); }
        }
        i += 1;
    }
    let mut jobs = Vec::new();
    for &n in &sizes {
        for f in &formats {
            let mut these = depths.clone();
            if deep_sizes.contains(&n) {
                these.extend([150.0, 200.0]);
            }
            for &stack in &these {
                let format: &'static str = match f.as_str() {
                    "cash" => "cash",
                    "cash_norake" => "cash_norake",
                    "tourney_bba" => "tourney_bba",
                    other => panic!("unknown format {other}"),
                };
                jobs.push(Job { n, format, stack });
            }
        }
    }
    // Biggest trees first so the threads finish together.
    let mut order: Vec<usize> = (0..jobs.len()).collect();
    order.sort_by_key(|&k| std::cmp::Reverse((jobs[k].n, jobs[k].stack as u64)));
    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, Frag)>> = Mutex::new(Vec::new());
    if !cache_dir.is_empty() {
        std::fs::create_dir_all(&cache_dir).expect("create cache dir");
    }
    let t_all = Instant::now();
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let slot = next.fetch_add(1, Ordering::SeqCst);
                if slot >= order.len() {
                    break;
                }
                let k = order[slot];
                let job = jobs[k].clone();
                let cache_file = if cache_dir.is_empty() {
                    None
                } else {
                    Some(format!("{cache_dir}/{}_{}_{}_{}.frag", job.n, job.format, job.stack, iters))
                };
                if let Some(path) = &cache_file {
                    if let Ok(text) = std::fs::read_to_string(path) {
                        if let Some((head, body)) = text.split_once('\n') {
                            let mut parts = head.split(' ');
                            let (Some(e), Some(sec)) = (parts.next(), parts.next()) else { continue };
                            if let (Ok(expl), Ok(seconds)) = (e.parse::<f64>(), sec.parse::<f64>()) {
                                eprintln!("{} players {} {} bb: cached", job.n, job.format, job.stack);
                                results.lock().unwrap().push((k, Frag { text: body.to_string(), exploitability: expl, seconds }));
                                continue;
                            }
                        }
                    }
                }
                let cfg = ladder_config(&job, iters);
                let t0 = Instant::now();
                let sol = solve_preflop(&cfg).expect("solve");
                let labels = default_seat_labels(job.n);
                let spots = sol.export_spots(&labels);
                let secs = t0.elapsed().as_secs_f64();
                eprintln!(
                    "{} players {} {} bb: {} nodes, expl {:.5} bb, {:.0} s, {} spots",
                    job.n, job.format, job.stack, sol.node_count(), sol.exploitability_bb, secs, spots.len()
                );
                let out = Out { job, cfg, nodes: sol.node_count(), exploitability: sol.exploitability_bb, seconds: secs, spots };
                let frag = Frag { text: fragment(&out), exploitability: out.exploitability, seconds: out.seconds };
                if let Some(path) = &cache_file {
                    let tmp = format!("{path}.tmp");
                    std::fs::write(&tmp, format!("{} {}\n{}", frag.exploitability, frag.seconds, frag.text)).expect("write cache");
                    std::fs::rename(&tmp, path).expect("finish cache file");
                }
                results.lock().unwrap().push((k, frag));
            });
        }
    });
    let mut results = results.into_inner().unwrap();
    results.sort_by_key(|(k, _)| *k);

    let mut json = String::new();
    json.push_str("{\"schema\":\"riverline-preflop-ladder/v1\",\"solver\":\"riverline-solver preflop v1 (vector DCFR, heads-up flops only)\",");
    json.push_str("\"classOrder\":[");
    json.push_str(&HAND_CLASS_LABELS.iter().map(|l| format!("\"{l}\"")).collect::<Vec<_>>().join(","));
    json.push_str("],\"configs\":[");
    for (idx, (_, o)) in results.iter().enumerate() {
        if idx > 0 { json.push(','); }
        json.push_str(&o.text);
    }
    json.push_str("]}");
    std::fs::write(&out_path, &json).expect("write output");
    let worst = results.iter().map(|(_, o)| o.exploitability).fold(0.0, f64::max);
    let total: f64 = results.iter().map(|(_, o)| o.seconds).sum();
    eprintln!(
        "wrote {} ({:.2} MB): {} configs, worst exploitability {:.5} bb/hand, {:.0} s wall, {:.0} s solving",
        out_path, json.len() as f64 / 1e6, results.len(), worst, t_all.elapsed().as_secs_f64(), total
    );
}
