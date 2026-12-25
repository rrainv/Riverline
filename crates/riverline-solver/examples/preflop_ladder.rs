//! Solves the preflop ladder (table sizes x formats x stack depths) and writes the named spots of
//! every tree to one JSON file. Deterministic: same code and arguments give the same bytes.
//!
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example preflop_ladder -- \
//!     --out engine/personal-strategy/data/preflop-ladder-v2.json --threads 6
//!
//! `--add` keeps the trees already in the output file and solves only what it lacks, for example
//! `--add --sizes 7,9`. Optional: `--formats cash,cash_norake,tourney_bba`, `--depths 10,20,40,100`, `--iters 300`.

use riverline_solver::pot_share::PotShare;
use riverline_solver::preflop::{solve_preflop, PreflopConfig, SpotExport, ALL_IN_MARK, CALL_MARK};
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

/// A spot's mix as text: runs of equal hands, three characters each (run length minus one, fold share,
/// call share, all in 64 steps). Every raise size and the jam count as one raise, the rest.
fn pack_mix(s: &SpotExport) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let n = HAND_CLASS_LABELS.len();
    let share = |h: usize, wanted: &[&str]| -> u32 {
        (0..s.actions.len()).filter(|&a| wanted.contains(&s.actions[a].as_str())).map(|a| u32::from(s.freq_u8[a * n + h])).sum()
    };
    let steps = |v: u32| (v * 63 + 127) / 255;
    let mixes: Vec<(u32, u32)> = (0..n)
        .map(|h| {
            let fold = steps(share(h, &["f"]));
            (fold, steps(share(h, &["c", "x"])).min(63 - fold))
        })
        .collect();
    let mut out = String::new();
    let mut start = 0;
    while start < n {
        let mut end = start + 1;
        while end < n && end - start < 64 && mixes[end] == mixes[start] {
            end += 1;
        }
        for v in [(end - start - 1) as u32, mixes[start].0, mixes[start].1] {
            out.push(T[v as usize] as char);
        }
        start = end;
    }
    out
}

/// Whether a seat with nothing in by choice puts chips in with junk. It happens on a few lines, nearly all with
/// callers (probably because a re-raise there makes every caller fold unasked; not proven). Such a spot
/// is left out, and the app answers from the nearest depth that has it or from the line without callers.
fn plays_junk(s: &SpotExport) -> bool {
    const TRASH: [&str; 10] = ["72o", "82o", "83o", "92o", "93o", "73o", "32o", "42o", "62o", "T2o"];
    let marks = [CALL_MARK, ALL_IN_MARK];
    let in_already = s.line.iter().any(|x| x.trim_end_matches(marks) == s.position);
    // The big blind closing the action against one raise has a price for almost anything.
    if s.kind == "rfi" || in_already || (s.position == "BB" && s.kind == "facing_open") {
        return false;
    }
    let Some(fold) = s.actions.iter().position(|a| a == "f") else { return false };
    let n = HAND_CLASS_LABELS.len();
    let folded: f64 = TRASH
        .iter()
        .map(|t| HAND_CLASS_LABELS.iter().position(|h| h == t).expect("a hand class"))
        .map(|h| f64::from(s.freq_u8[fold * n + h]) / 255.0)
        .sum();
    1.0 - folded / TRASH.len() as f64 > 0.1
}

/// The trees of a file this program wrote, as `(table size, format, stack)` and JSON text.
fn trees_in(json: &str) -> Vec<((usize, String, f64), String)> {
    const HEAD: &str = "{\"tableSize\":";
    let field = |tree: &str, name: &str| -> String {
        let from = tree.find(&format!("\"{name}\":")).unwrap_or_else(|| panic!("a tree without {name}")) + name.len() + 3;
        let to = from + tree[from..].find(',').expect("end of field");
        tree[from..to].trim_matches('"').to_string()
    };
    let Some(start) = json.find(HEAD) else { return Vec::new() };
    let body = json[start..].trim_end().strip_suffix("]}").expect("end of the file");
    body.split(&format!(",{HEAD}"))
        .enumerate()
        .map(|(i, t)| if i == 0 { t.to_string() } else { format!("{HEAD}{t}") })
        .map(|t| {
            let key = (field(&t, "tableSize").parse().expect("table size"), field(&t, "format"), field(&t, "stackBb").parse().expect("stack"));
            (key, t)
        })
        .collect()
}

/// Sizes by depth.
fn ladder_config(job: &Job, iterations: u32, allow_limp: bool) -> PreflopConfig {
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
        allow_limp,
        rake_pct: if job.format == "cash" { 0.05 } else { 0.0 },
        rake_cap_bb: if job.format == "cash" { 2.5 } else { 0.0 },
        share: Some(PotShare::measured()),
        three_way: job.n > 2,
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
        "{{\"tableSize\":{},\"format\":\"{}\",\"stackBb\":{},\"rakePct\":{},\"rakeCapBb\":{},\"bbAnteBb\":{},\"openBb\":{},\"sbOpenBb\":{},\"huOpenBb\":{},\"threeBetIpMult\":{},\"threeBetOopMult\":{},\"fourBetMult\":{},\"iterations\":{},\"nodes\":{},\"exploitabilityBb\":{},\"spots\":{{",
        o.job.n, o.job.format, num(o.job.stack), num(o.cfg.rake_pct), num(o.cfg.rake_cap_bb),
        num(o.cfg.bb_ante_bb), num(o.cfg.open_size_bb), num(o.cfg.sb_open_size_bb), num(o.cfg.hu_open_size_bb),
        num(o.cfg.three_bet_ip), num(o.cfg.three_bet_oop), num(o.cfg.four_bet),
        o.cfg.iterations, o.nodes, num(o.exploitability)
    ));
    // Spots with callers are kept at every other depth; the app reads between the depths that have them.
    let with_callers = [10.0, 15.0, 20.0, 30.0, 50.0, 100.0, 200.0].contains(&o.job.stack);
    let kept = o.spots.iter().filter(|s| (with_callers || !s.line.iter().any(|x| x.ends_with(CALL_MARK))) && !plays_junk(s));
    for (si, s) in kept.enumerate() {
        if si > 0 { json.push(','); }
        json.push_str(&format!("\"{}|{}|{}\":\"{}\"", s.kind, s.position, s.line.join(">"), pack_mix(s)));
    }
    json.push_str("}}");
    json
}

fn num(v: f64) -> String {
    let s = format!("{v:.6}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut out_path = String::from("engine/personal-strategy/data/preflop-ladder-v2.json");
    let mut sizes: Vec<usize> = (2..=9).collect();
    let mut formats = vec!["cash".to_string(), "cash_norake".to_string(), "tourney_bba".to_string()];
    let mut depths: Vec<f64> = vec![10.0, 12.0, 15.0, 20.0, 25.0, 30.0, 40.0, 50.0, 60.0, 80.0, 100.0];
    // Deep stacks (150 and 200 bb) only for the smaller tables, where they matter and cost little.
    let mut deep_sizes: Vec<usize> = vec![2, 3, 4, 5, 6];
    let mut add = false;
    let mut allow_limp = false;
    let mut iters = 800u32;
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
            "--add" => { add = true; }
            "--allow-limp" => { allow_limp = true; }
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
    let kept = if add { trees_in(&std::fs::read_to_string(&out_path).expect("read the file to add to")) } else { Vec::new() };
    jobs.retain(|j| !kept.iter().any(|((n, f, s), _)| *n == j.n && f == j.format && *s == j.stack));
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
                let cfg = ladder_config(&job, iters, allow_limp);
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
    let results = results.into_inner().unwrap();
    // By table size, then in the order of the formats and depths.
    let mut trees = kept;
    trees.extend(results.iter().map(|(k, o)| ((jobs[*k].n, jobs[*k].format.to_string(), jobs[*k].stack), o.text.clone())));
    let format_rank = |f: &str| ["cash", "cash_norake", "tourney_bba"].iter().position(|x| *x == f);
    trees.sort_by(|((n1, f1, s1), _), ((n2, f2, s2), _)| {
        n1.cmp(n2).then(format_rank(f1).cmp(&format_rank(f2))).then(s1.total_cmp(s2))
    });

    let mut json = String::new();
    json.push_str("{\"schema\":\"riverline-preflop-ladder/v2\",\"solver\":\"riverline-solver preflop v2 (vector DCFR, up to three players to a flop)\",");
    json.push_str("\"classOrder\":[");
    json.push_str(&HAND_CLASS_LABELS.iter().map(|l| format!("\"{l}\"")).collect::<Vec<_>>().join(","));
    json.push_str("],\"configs\":[");
    for (idx, (_, text)) in trees.iter().enumerate() {
        if idx > 0 { json.push(','); }
        json.push_str(text);
    }
    json.push_str("]}");
    std::fs::write(&out_path, &json).expect("write output");
    let worst = results.iter().map(|(_, o)| o.exploitability).fold(0.0, f64::max);
    let total: f64 = results.iter().map(|(_, o)| o.seconds).sum();
    eprintln!(
        "wrote {} ({:.2} MB): {} trees, {} of them new, worst new exploitability {:.5} bb/hand, {:.0} s wall, {:.0} s solving",
        out_path, json.len() as f64 / 1e6, trees.len(), results.len(), worst, t_all.elapsed().as_secs_f64(), total
    );
}
