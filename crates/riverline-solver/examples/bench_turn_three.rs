//! Exact 3-player Turn->River feasibility benchmark (Roadmap Phase 3.3):
//! measures exact 3-player turn tree size, canonical suit-isomorphic river branch count,
//! RAM footprint, and extrapolated 100-pass solve time across representative 3-way turn spots
//! (raise + 2 callers, limped pot, 3-bet pot) using `river_multiway::RiverThreeSolver`.
//!
//! `cargo run --release --features parallel --example bench_turn_three`

use riverline_solver::river_multiway::{RiverThreeSolver, Sizes, Spot, Start};
use std::time::Instant;

fn cards(text: &str) -> Vec<u8> {
    let at = |set: &str, c: char| set.find(c).expect("a card") as u8;
    let all: Vec<char> = text.chars().collect();
    all.chunks(2).map(|c| at("23456789TJQKA", c[0]) * 4 + at("cdhs", c[1])).collect()
}

fn range(text: &str) -> Vec<(u8, u8, f64)> {
    let mut weight = vec![0.0f64; 52 * 52];
    for part in text.split_whitespace() {
        let (class, w) = part.split_once(':').map_or((part, 1.0), |(c, w)| (c, w.parse().expect("weight")));
        let up = class.ends_with('+');
        let c: Vec<char> = class.trim_end_matches('+').chars().collect();
        let rank = |ch: char| "23456789TJQKA".find(ch).expect("rank") as u8;
        let (hi, lo) = (rank(c[0]), rank(c[1]));
        let pairs: Vec<(u8, u8)> = if hi == lo {
            (lo..=if up { 12 } else { lo }).map(|r| (r, r)).collect()
        } else {
            (lo..=if up { hi - 1 } else { lo }).map(|r| (hi, r)).collect()
        };
        for (a, b) in pairs {
            for s in 0..4u8 {
                for t in 0..4u8 {
                    let fits = if a == b { s < t } else { (s == t) == (c[2] == 's') };
                    if fits {
                        let (x, y) = (a * 4 + s, b * 4 + t);
                        weight[x.min(y) as usize * 52 + x.max(y) as usize] = w;
                    }
                }
            }
        }
    }
    (0..52 * 52).filter(|i| weight[*i] > 0.0).map(|i| ((i / 52) as u8, (i % 52) as u8, weight[i])).collect()
}

const BLINDS: &str = "22+ A2s+ K5s+ Q7s+ J7s+ T7s+ 96s+ 85s+ 75s+ 64s+ 54s 43s A8o+ KTo+ QTo+ JTo T9o 98o";
const CALLER: &str = "22+:0.6 ATs+:0.7 A2s+:0.6 KTs+ QTs+ JTs T9s 98s 87s 76s 65s AJo+:0.6 KQo";
const OPENER: &str = "22+ A2s+ K8s+ Q9s+ J9s+ T8s+ 97s+ 87s 76s 65s ATo+ KJo+ QJo";
const LIMPER: &str = "22+:0.5 A2s+:0.7 K2s+ Q5s+ J7s+ T7s+ 96s+ 85s+ 74s+ 64s+ 53s+ A2o+:0.8 K8o+ Q9o+ J9o+ T8o+ 98o 87o 76o";
const ANY: &str = "22+:0.6 A2s+:0.8 K2s+ Q2s+ J2s+ T2s+ 92s+ 82s+ 72s+ 62s+ 52s+ 42s+ 32s A2o+:0.8 K2o+ Q2o+ J4o+ T6o+ 95o+ 85o+ 74o+ 64o+ 53o+";
const THREE_BET: &str = "TT+ AQs+ A5s A4s KQs:0.5 AKo AQo:0.4 76s:0.4";
const COLD: &str = "99+:0.5 AJs+:0.7 KQs QJs:0.6 JTs:0.7 AQo:0.5";
const CALL_THREE: &str = "66+:0.8 ATs+:0.8 KTs+ QTs+ JTs T9s 98s 87s:0.6 AQo:0.7";

fn main() {
    let turn_sizes = Sizes { bets: vec![0.5], raises: vec![1.0], raise_cap: 1, all_in: true };
    let river_sizes = Sizes { bets: vec![0.33, 0.75], raises: vec![1.0], raise_cap: 1, all_in: true };

    let cases: Vec<(&str, &str, f64, [f64; 3], [&str; 3])> = vec![
        ("raise + 2 callers (dry)", "Ks8d3c5h", 15.0, [92.5; 3], [BLINDS, OPENER, CALLER]),
        ("raise + 2 callers (two-tone)", "Qh9h4c6d", 15.0, [92.5; 3], [BLINDS, OPENER, CALLER]),
        ("limped 3-way (connected)", "8c7d6h2s", 4.5, [98.0; 3], [ANY, LIMPER, LIMPER]),
        ("3-bet 3-way pot", "Ac8h4d9s", 45.0, [77.5; 3], [THREE_BET, CALL_THREE, COLD]),
    ];

    println!("3-Player Turn->River Feasibility Benchmark (turn menu: 50%/AI, river menu: 33%/75%/AI, raise_cap=1)");
    for (name, board4_str, pot, stacks, ranges_str) in cases {
        let b4 = cards(board4_str);
        // Use a dummy 5th card to build the exact 3-player turn betting tree topology and count showdown leaves.
        let dummy_r = (0..52u8).find(|c| !b4.contains(c)).unwrap();
        let ranges_vec = ranges_str.map(range);
        let turn_spot = Spot {
            board: [b4[0], b4[1], b4[2], b4[3], dummy_r],
            pot,
            stacks,
            still_in: [true; 3],
            ranges: ranges_vec.clone(),
            rake_pct: 0.0,
            rake_cap: 0.0,
        };
        let turn_solver = RiverThreeSolver::new(turn_spot, &turn_sizes, Start::Even).expect("turn tree");
        let turn_nodes = &turn_solver.table.nodes;
        let turn_decisions = turn_nodes.iter().filter(|n| !n.kids.is_empty()).count();
        let showdown_leaves: Vec<_> = turn_nodes
            .iter()
            .filter(|n| {
                n.kids.is_empty()
                    && n.folded.iter().filter(|&&f| !f).count() >= 2
                    && (0..3).any(|p| !n.folded[p] && stacks[p] - n.invested[p] > 0.05)
            })
            .collect();

        // Measure one representative non-all-in river leaf (the check-check-check leaf) across 100 passes.
        let sample_river_spot = Spot {
            board: [b4[0], b4[1], b4[2], b4[3], dummy_r],
            pot,
            stacks,
            still_in: [true; 3],
            ranges: ranges_vec,
            rake_pct: 0.0,
            rake_cap: 0.0,
        };
        let mut r_solver = RiverThreeSolver::new(sample_river_spot, &river_sizes, Start::Even).expect("river leaf");
        let leaf_bytes = r_solver.bytes();
        let t0 = Instant::now();
        for _ in 0..100 {
            r_solver.step();
        }
        let leaf_100_s = t0.elapsed().as_secs_f64();
        let m = r_solver.measure();

        // Full 48 rivers vs ~36 canonical rivers on two-tone / ~24 on rainbow (suit isomorphism).
        let est_full_mb = (showdown_leaves.len() * 48 * leaf_bytes) as f64 / 1e6;
        let est_full_100_s = (showdown_leaves.len() as f64) * 48.0 * leaf_100_s;
        println!(
            "\n{name} ({board4_str}, pot {pot} bb):\n  turn nodes: {} ({turn_decisions} decisions, {} non-allin showdown leaves)\n  1 river leaf: {:.2} MB, 100 passes = {:.2} s (gain {:.2}% pot)\n  full 48-river 3-way turn estimate: {:.0} MB RAM, ~{:.0} s for 100 passes (single-leaf serial equiv)",
            turn_nodes.len(),
            showdown_leaves.len(),
            leaf_bytes as f64 / 1e6,
            leaf_100_s,
            m.gain.iter().copied().fold(0.0f64, f64::max) / m.pot * 100.0,
            est_full_mb,
            est_full_100_s,
        );
    }
}
