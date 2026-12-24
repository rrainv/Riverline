//! Three-player rivers: how long, how big, and how much a single player could still gain.
//!
//! `cargo run --release --features parallel --example bench_river_three -- [passes] [--deep] [--starts] [--plain]`
//!
//! The gain is exact for each player against the other two as they are. It is a measurement, not a
//! proof of best play: with three players, other stable answers can exist. `--deep` allows three raises
//! instead of one. `--starts` solves from
//! several starting points, each until nobody can gain 0.1 % of the pot (or `passes` are done), and
//! prints how far the answers differ. `--plain` times one round of ending
//! values against listing every deal, where that takes seconds.

use riverline_solver::river_multiway::{RiverThreeSolver, Sizes, Spot, Start};
use std::time::Instant;

fn cards(text: &str) -> Vec<u8> {
    let at = |set: &str, c: char| set.find(c).expect("a card") as u8;
    let all: Vec<char> = text.chars().collect();
    all.chunks(2).map(|c| at("23456789TJQKA", c[0]) * 4 + at("cdhs", c[1])).collect()
}

/// A range from classes such as "77+", "ATs+", "KQo", "A5s", each with an optional ":weight".
fn range(text: &str) -> Vec<(u8, u8, f64)> {
    let mut weight = vec![0.0f64; 52 * 52];
    for part in text.split_whitespace() {
        let (class, w) = part.split_once(':').map_or((part, 1.0), |(c, w)| (c, w.parse().expect("a weight")));
        let up = class.ends_with('+');
        let c: Vec<char> = class.trim_end_matches('+').chars().collect();
        let rank = |c: char| "23456789TJQKA".find(c).expect("a rank") as u8;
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

fn spots() -> Vec<(&'static str, Spot)> {
    let spot = |board: &str, pot: f64, stacks: [f64; 3], ranges: [&str; 3]| Spot {
        board: cards(board).try_into().expect("five cards"),
        pot,
        stacks,
        still_in: [true; 3],
        ranges: ranges.map(range),
        rake_pct: 0.0,
        rake_cap: 0.0,
    };
    let raised = [BLINDS, OPENER, CALLER];
    let limped = [ANY, LIMPER, LIMPER];
    let reraised = [THREE_BET, CALL_THREE, COLD];
    vec![
        ("raised, dry", spot("Ks8d3c5h2s", 20.0, [90.0; 3], raised)),
        ("raised, paired", spot("Jh7c7d4s2h", 24.0, [88.0; 3], raised)),
        ("raised, flush", spot("Qh9h4h6cTs", 24.0, [88.0; 3], raised)),
        ("raised, short stack", spot("Ad9s6c5dJh", 30.0, [85.0, 85.0, 18.0], raised)),
        ("limped, straight", spot("8c7d6h5sQd", 6.0, [97.0; 3], limped)),
        ("limped, dry", spot("Kd9c4s2hTc", 9.0, [40.0; 3], limped)),
        ("3-bet pot", spot("Ac8h4d9sQs", 60.0, [70.0; 3], reraised)),
    ]
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |f: &str| args.iter().any(|a| a == f);
    let most: u32 = args.iter().find_map(|a| a.parse().ok()).unwrap_or(400);
    let sizes = Sizes { bets: vec![0.33, 0.75], raises: vec![1.0], raise_cap: if has("--deep") { 3 } else { 1 }, all_in: true };
    println!("Largest gain of one player alone, in % of the pot. A measurement, not a proof of best play.");
    for (name, spot) in spots() {
        if has("--starts") {
            starts(name, &spot, &sizes, most);
            continue;
        }
        let mut solver = RiverThreeSolver::new(spot, &sizes, Start::Even).expect("a valid spot");
        let t = &solver.table;
        let deciding = t.nodes.iter().filter(|n| !n.kids.is_empty()).count();
        let actions: usize = t.nodes.iter().map(|n| n.kids.len()).sum();
        println!(
            "\n{name}: hands {:?}, {} nodes, {deciding} decisions, {actions} actions, {:.1} MB",
            [0, 1, 2].map(|p| t.hand_count(p)), t.nodes.len(), solver.bytes() as f64 / 1e6
        );
        if has("--plain") {
            if (0..3).map(|p| t.hand_count(p)).product::<usize>() < 1_000_000 {
                plain(&solver);
            }
            continue;
        }
        let (mut seconds, mut hit) = (0.0, None);
        for goal in [10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 800, 1600].into_iter().filter(|g| *g <= most) {
            let from = Instant::now();
            while solver.passes() < goal {
                solver.step();
            }
            seconds += from.elapsed().as_secs_f64();
            let from = Instant::now();
            let m = solver.measure();
            let checked = from.elapsed().as_secs_f64();
            let pct = |v: [f64; 3]| v.map(|v| (v / m.pot * 1e3).round() / 10.0);
            println!(
                "  {goal:4} passes {seconds:6.2} s  gain {:6.3} %  each {:.3?}  values {:?}  (measured in {checked:.2} s)",
                m.worst_gain_pct(), m.gain.map(|g| g / m.pot * 100.0), pct(m.value)
            );
            if hit.is_none() && m.worst_gain_pct() <= 1.0 {
                hit = Some((goal, seconds));
            }
        }
        println!("  1 % reached: {hit:?}");
    }
}

/// One player's ending values, both ways.
fn plain(solver: &RiverThreeSolver) {
    let t = &solver.table;
    let reach: [Vec<f64>; 3] = [0, 1, 2].map(|p| vec![1.0 / t.hand_count(p) as f64; t.reach_len(p)]);
    let view = [&reach[0][..], &reach[1][..], &reach[2][..]];
    let from = Instant::now();
    let fast = t.fast_leaf_values(2, view);
    let quick = from.elapsed().as_secs_f64();
    let from = Instant::now();
    let slow = t.plain_leaf_values(2, view);
    let long = from.elapsed().as_secs_f64();
    let scale = slow.iter().fold(0.0f64, |m, v| m.max(v.abs()));
    let off = fast.iter().zip(&slow).fold(0.0f64, |m, (a, b)| m.max((a - b).abs()));
    println!("  every deal listed {long:.2} s, fast {quick:.4} s: {:.0} times; largest difference {:.1e} of the largest value", long / quick, off / scale);
}

/// The same spot from several starting points.
fn starts(name: &str, spot: &Spot, sizes: &Sizes, passes: u32) {
    println!("\n{name}");
    let mut first: Option<Vec<(f64, Vec<f64>)>> = None;
    for start in [Start::Even, Start::Passive, Start::Aggressive, Start::Random(1), Start::Random(2)] {
        let mut solver = RiverThreeSolver::new(spot.clone(), sizes, start).expect("a valid spot");
        solver.solve_until(0.1, passes, |_, _| true);
        let avg = solver.average();
        let t = &solver.table;
        let m = t.measure(&avg);
        let play: Vec<(f64, Vec<f64>)> =
            (0..t.nodes.len()).map(|n| if t.nodes[n].kids.is_empty() { (0.0, vec![]) } else { t.node_play(&avg, n) }).collect();
        let base = first.get_or_insert_with(|| play.clone());
        // Half the summed difference in action frequencies: the share of hands that act differently, net.
        let apart = |n: usize| base[n].1.iter().zip(&play[n].1).map(|(a, b)| (a - b).abs()).sum::<f64>() / 2.0;
        let often = (0..play.len()).filter(|n| base[*n].0 >= 0.05);
        let worst = often.map(|n| (apart(n), n)).fold((0.0, 0), |a, b| if b.0 > a.0 { b } else { a });
        let steps: f64 = base.iter().map(|b| b.0).sum();
        let mean = (0..play.len()).map(|n| base[n].0 * apart(n)).sum::<f64>() / steps;
        println!(
            "  {:<11} {:4} passes  gain {:.3} %  values {:.2?} % of pot  first decision {:.1?}  apart from the first start: {:.1} points first decision, {:.1} mean, {:.1} worst common decision",
            format!("{start:?}"), solver.passes(), m.worst_gain_pct(), m.value.map(|v| v / m.pot * 100.0),
            play[0].1.iter().map(|f| f * 100.0).collect::<Vec<_>>(), apart(0) * 100.0, mean * 100.0, worst.0 * 100.0
        );
    }
}
