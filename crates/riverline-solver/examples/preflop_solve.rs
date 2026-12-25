//! Solves one preflop tree and prints the headline numbers.
//!
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example preflop_solve -- \
//!     --players 6 --stack 100 --iters 300

use riverline_solver::pot_share::PotShare;
use riverline_solver::preflop::{count_nodes, solve_preflop, PreflopConfig};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut cfg = PreflopConfig { share: Some(PotShare::measured()), ..PreflopConfig::default() };
    let mut nodes_only = false;
    let mut histories: Vec<String> = Vec::new();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--players" => { i += 1; cfg.n_players = args[i].parse().unwrap(); }
            "--stack" => { i += 1; cfg.stack_bb = args[i].parse().unwrap(); }
            "--iters" => { i += 1; cfg.iterations = args[i].parse().unwrap(); }
            "--rake" => { i += 1; cfg.rake_pct = args[i].parse().unwrap(); cfg.rake_cap_bb = 3.0; }
            "--nodes-only" => { nodes_only = true; }
            "--three-way" => { cfg.three_way = true; }
            "--allow-limp" => { cfg.allow_limp = true; }
            "--rake-cap" => { i += 1; cfg.rake_cap_bb = args[i].parse().unwrap(); }
            "--equity-only" => { cfg.share = None; }
            "--history" => { i += 1; histories.push(args[i].clone()); }
            "--bb-ante" => { i += 1; cfg.bb_ante_bb = args[i].parse().unwrap(); }
            other => { eprintln!("unknown flag {other}"); std::process::exit(1); }
        }
        i += 1;
    }
    if nodes_only {
        println!("{} players, {} bb: {} nodes", cfg.n_players, cfg.stack_bb, count_nodes(&cfg));
        return;
    }
    let t0 = Instant::now();
    let sol = solve_preflop(&cfg).unwrap();
    println!(
        "{} players, {} bb: {} nodes, {} iterations, {:.1} s, exploitability {:.4} bb/hand ({:?})",
        cfg.n_players,
        cfg.stack_bb,
        sol.node_count(),
        sol.iterations,
        t0.elapsed().as_secs_f64(),
        sol.exploitability_bb,
        sol.exploitability_by_player.iter().map(|v| (v * 1e4).round() / 1e4).collect::<Vec<_>>()
    );
    let n = cfg.n_players;
    let mut prefix = String::new();
    for seat in 0..n.saturating_sub(1) {
        if let Some(mix) = sol.mix_at(&prefix) {
            let labels: Vec<String> = mix.actions.iter().map(|a| format!("{a:?}")).collect();
            let pcts: Vec<String> = (0..mix.actions.len())
                .map(|a| format!("{:.1}%", sol.action_pct(&prefix, a).unwrap()))
                .collect();
            println!("seat {seat} first in (history '{prefix}'): {} = {}", labels.join(" / "), pcts.join(" / "));
        }
        if !prefix.is_empty() { prefix.push('-'); }
        prefix.push('f');
    }
    for h in &histories {
        match sol.mix_at(h) {
            Some(mix) => {
                let line: Vec<String> = mix
                    .actions
                    .iter()
                    .enumerate()
                    .map(|(a, act)| format!("{act:?} {:.1}%", sol.reached_action_pct(h, a).unwrap()))
                    .collect();
                println!("seat {} at '{h}': {}", mix.player, line.join(" / "));
                for class in ["AA", "KK", "AKs", "76s"] {
                    let x = (0..169).find(|&x| riverline_solver::preflop::PreflopSolution::class_label(x) == class).unwrap();
                    let mix_x: Vec<String> = mix.freq.iter().map(|f| format!("{:.0}", f[x] * 100.0)).collect();
                    println!("    {class} {}", mix_x.join("/"));
                }
            }
            None => println!("no decision at '{h}'"),
        }
    }
}
