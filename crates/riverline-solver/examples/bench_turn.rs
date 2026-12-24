//! How good and how fast the app's turn solve is, on boards that are hard for it.
//!
//! Ranges come from this crate's own preflop solve, boards are wide open ones (nobody bet the flop), so
//! the trees are the biggest the app asks for. As it stands it compares the app's answer with a much
//! tighter solve that keeps every river hand apart (half a minute a spot). `-- quick` times the app's
//! solve, `-- floor` shows what grouping river hands costs, `exact` after either leaves the grouping
//! out. SPOT=T85 runs only the spots with that in their name.
//!
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --features parallel --example bench_turn -- quick

use riverline_solver::preflop::{solve_preflop, PreflopConfig, PreflopSolution};
use riverline_solver::pushfold::HAND_CLASS_LABELS;
use riverline_solver::river::RiverNodeFlat;
use riverline_solver::turn::{build_canonical_river_branches, build_grouped_river_branches, build_street_tree, every_river, TurnSolverCore};
use std::time::Instant;

fn flag(name: &str) -> bool {
    std::env::args().any(|a| a == name)
}

const RANKS: &[u8; 13] = b"23456789TJQKA";
const BETS: [f64; 3] = [0.33, 0.75, 1.25];
/// How exact the hand by hand solve is, in percent of the pot.
const REFERENCE: f64 = 0.2;

fn card(text: &str) -> u8 {
    let b = text.as_bytes();
    let rank = RANKS.iter().position(|r| *r == b[0]).expect("rank") as u8;
    rank * 4 + b"cdhs".iter().position(|s| *s == b[1]).expect("suit") as u8
}

fn class_index(c0: u8, c1: u8) -> usize {
    let (hi, lo) = ((c0 / 4).max(c1 / 4), (c0 / 4).min(c1 / 4));
    let mut label = format!("{}{}", RANKS[hi as usize] as char, RANKS[lo as usize] as char);
    if hi != lo {
        label.push(if c0 % 4 == c1 % 4 { 's' } else { 'o' });
    }
    HAND_CLASS_LABELS.iter().position(|l| *l == label).expect("class")
}

struct Spot {
    name: &'static str,
    board: [&'static str; 4],
    /// Weight per hand class, the player out of position first.
    ranges: [Vec<f64>; 2],
    pot_bb: f64,
    stack_bb: f64,
    /// How much more often the first player holds a flush draw than the class weights say.
    draws: f64,
}

fn spots(sol: &PreflopSolution) -> Vec<Spot> {
    let taken = |history: &str, action: usize| -> Vec<f64> {
        sol.mix_at(history).unwrap_or_else(|| panic!("no node at '{history}'")).freq[action].to_vec()
    };
    // Actions are listed fold, call, raise; an open is the second of fold and raise.
    let btn = || [taken("f-f-f-r2.5-f", 1), taken("f-f-f", 1)];
    let blinds = || [taken("f-f-f-f", 1), taken("f-f-f-f-r3", 1)];
    let spot = |name, board, ranges, pot_bb, stack_bb| Spot { name, board, ranges, pot_bb, stack_bb, draws: 1.0 };
    vec![
        spot("BTN BB 876 then T", ["8h", "7s", "6d", "Tc"], btn(), 5.5, 97.5),
        spot("BTN BB K94 then 7", ["Kh", "9s", "4d", "7c"], btn(), 5.5, 97.5),
        spot("BTN BB A72 then 2", ["Ah", "7s", "2d", "2c"], btn(), 5.5, 97.5),
        spot("BTN BB Q83 one suit then A", ["Qh", "8h", "3h", "As"], btn(), 5.5, 97.5),
        spot("SB BB AQJ then 4", ["Ah", "Qs", "Jd", "4c"], blinds(), 6.0, 97.0),
        spot("BTN BB K94 two suits then 7", ["Kh", "9h", "4d", "7c"], btn(), 5.5, 97.5),
        Spot { draws: 4.0, ..spot("same, many flush draws", ["Kh", "9h", "4d", "7c"], btn(), 5.5, 97.5) },
        spot("BTN BB T85 two and two then 3", ["Th", "8h", "5d", "3d"], btn(), 5.5, 97.5),
        spot("BTN BB K72 then 7, 40 bb", ["Kh", "7s", "2d", "7c"], btn(), 5.5, 37.5),
    ]
}

fn core_for(spot: &Spot, grouped: bool) -> (TurnSolverCore, usize) {
    let board = spot.board.map(card);
    let (mut c0, mut c1, mut w0, mut w1) = (vec![], vec![], vec![], vec![]);
    for a in 0..52u8 {
        for b in a + 1..52u8 {
            if board.contains(&a) || board.contains(&b) {
                continue;
            }
            let k = class_index(a, b);
            // The app leaves out hands neither player holds.
            if spot.ranges[0][k] > 0.001 || spot.ranges[1][k] > 0.001 {
                c0.push(a);
                c1.push(b);
                let draw = a % 4 == b % 4 && board.iter().filter(|c| **c % 4 == a % 4).count() == 2;
                w0.push(spot.ranges[0][k] * if draw { spot.draws } else { 1.0 });
                w1.push(spot.ranges[1][k]);
            }
        }
    }
    let scale = |w: Vec<f64>| -> Vec<f64> {
        let sum: f64 = w.iter().sum();
        w.iter().map(|v| v / sum).collect()
    };
    let (w0, w1) = (scale(w0), scale(w1));
    let tree = build_street_tree(spot.pot_bb, spot.stack_bb, &BETS, &[1.0], 1, true);
    let rivers: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = tree
        .iter()
        .map(|n| {
            let left = spot.stack_bb - n.invest0;
            (n.is_terminal && n.terminal_reason == 1 && left > 0.05).then(|| {
                let pot = spot.pot_bb + 2.0 * n.invest0;
                (pot, n.invest0, build_street_tree(pot, left, &BETS, &[1.0], 1, true))
            })
        })
        .collect();
    let branches = if grouped {
        build_grouped_river_branches(board, &every_river(&board), &c0, &c1, &w0, &w1)
    } else {
        build_canonical_river_branches(board, &c0, &c1, &w0, &w1)
    };
    let hands = c0.len();
    (TurnSolverCore::new(spot.pot_bb, 0.0, 0.0, 1.5, 0.5, 3.0, c0, c1, w0, w1, tree, branches, rivers), hands)
}

/// Only the time to 1% of the pot, stopping the way the app does.
fn quick(spot: &Spot, mut core: TurnSolverCore, hands: usize) {
    let (t, mut checks) = (Instant::now(), 0);
    core.solve_until(spot.pot_bb * 0.01, 500, |_, loss| {
        checks += i32::from(loss.is_some());
        true
    });
    let seconds = t.elapsed().as_secs_f64();
    let pct = core.compute_best_response().2 / spot.pot_bb * 100.0;
    println!("{:<30} {hands} hands | {:>3} passes, {checks} checks | {seconds:>5.2} s | {pct:.2}%", spot.name, core.iteration());
}

/// What grouping river hands costs: the exact loss long after the grouped one has all but vanished.
fn floor(spot: &Spot, mut core: TurnSolverCore) {
    for passes in [200, 400] {
        core.step_iterations(passes - core.iteration());
        let share = |bb: f64| bb / spot.pot_bb * 100.0;
        let (thought, really) = (share(core.estimate_exploitability()), share(core.compute_best_response().2));
        println!("{:<30} {passes} passes | thought {thought:.2}%, really {really:.2}%", spot.name);
    }
}

/// The app's answer next to a hand by hand solve of the same tree: what the first decision gives up
/// by that solve's values, and how far the mixes are apart.
fn compare(spot: &Spot, mut core: TurnSolverCore, hands: usize) {
    core.solve_until(spot.pot_bb * 0.01, 500, |_, _| true);
    let mix = core.avg_turn_strategy_for_node(0);
    let mut reference = core_for(spot, false).0;
    reference.solve_until(spot.pot_bb * REFERENCE / 100.0, 1500, |_, _| true);
    let evs = reference.action_evs_for_node(0);
    let best = reference.avg_turn_strategy_for_node(0);
    let actions = best.len() / hands;
    let (mut lost, mut moved) = (0.0, 0.0);
    for h in 0..hands {
        let w = reference.oop_prior[h];
        let ev = |a: usize| evs[a * hands + h];
        if w <= 0.0 || (0..actions).any(|a| !ev(a).is_finite()) {
            continue;
        }
        let top = (0..actions).map(ev).fold(f64::MIN, f64::max);
        lost += w * (top - (0..actions).map(|a| mix[a * hands + h] * ev(a)).sum::<f64>());
        moved += w * 0.5 * (0..actions).map(|a| (mix[a * hands + h] - best[a * hands + h]).abs()).sum::<f64>();
    }
    println!("{:<30} first decision gives up {:.3}% | mix differs {:.1}%", spot.name, lost / spot.pot_bb * 100.0, moved * 100.0);
}

fn main() {
    let t = Instant::now();
    let sol = solve_preflop(&PreflopConfig { iterations: 300, ..PreflopConfig::default() }).expect("preflop");
    eprintln!("preflop {:.1} s", t.elapsed().as_secs_f64());
    for spot in spots(&sol) {
        if std::env::var("SPOT").is_ok_and(|want| !spot.name.contains(&want)) {
            continue;
        }
        let (core, hands) = core_for(&spot, !flag("exact"));
        if flag("quick") {
            quick(&spot, core, hands);
        } else if flag("floor") {
            floor(&spot, core);
        } else {
            compare(&spot, core, hands);
        }
    }
}
