//! How long a turn solve takes to reach each level of exactness, on boards that are hard for it.
//!
//! Ranges come from this crate's own preflop solve, boards are wide open ones (nobody bet the flop), so
//! the trees are the biggest the app asks for. For every stopping point it prints the passes, the
//! seconds (checks left out), and what the first player's mix gives up against a much tighter solve of
//! the same tree, in percent of the pot, next to how far the mix itself is from it.
//!
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --features parallel --example bench_turn

use riverline_solver::preflop::{solve_preflop, PreflopConfig, PreflopSolution};
use riverline_solver::pushfold::HAND_CLASS_LABELS;
use riverline_solver::river::RiverNodeFlat;
use riverline_solver::turn::{build_canonical_river_branches, build_street_tree, TurnSolverCore};
use std::time::Instant;

const RANKS: &[u8; 13] = b"23456789TJQKA";
const BETS: [f64; 3] = [0.33, 0.75, 1.25];
const STOPS: [f64; 7] = [3.0, 2.0, 1.5, 1.0, 0.7, 0.5, 0.3];
const REFERENCE: f64 = 0.1;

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
}

fn spots(sol: &PreflopSolution) -> Vec<Spot> {
    let taken = |history: &str, action: usize| -> Vec<f64> {
        sol.mix_at(history).unwrap_or_else(|| panic!("no node at '{history}'")).freq[action].to_vec()
    };
    // Actions are listed fold, call, raise; an open is the second of fold and raise.
    let btn = || [taken("f-f-f-r2.5-f", 1), taken("f-f-f", 1)];
    let blinds = || [taken("f-f-f-f", 1), taken("f-f-f-f-r3", 1)];
    let spot = |name, board, ranges, pot_bb, stack_bb| Spot { name, board, ranges, pot_bb, stack_bb };
    vec![
        spot("BTN BB 876 then T", ["8h", "7s", "6d", "Tc"], btn(), 5.5, 97.5),
        spot("BTN BB K94 then 7", ["Kh", "9s", "4d", "7c"], btn(), 5.5, 97.5),
        spot("BTN BB A72 then 2", ["Ah", "7s", "2d", "2c"], btn(), 5.5, 97.5),
        spot("BTN BB Q83 one suit then A", ["Qh", "8h", "3h", "As"], btn(), 5.5, 97.5),
        spot("SB BB AQJ then 4", ["Ah", "Qs", "Jd", "4c"], blinds(), 6.0, 97.0),
        spot("BTN BB K72 then 7, 40 bb", ["Kh", "7s", "2d", "7c"], btn(), 5.5, 37.5),
    ]
}

fn core_for(spot: &Spot) -> (TurnSolverCore, usize) {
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
                w0.push(spot.ranges[0][k]);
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
    let branches = build_canonical_river_branches(board, &c0, &c1, &w0, &w1);
    let hands = c0.len();
    (TurnSolverCore::new(spot.pot_bb, 0.0, 0.0, 1.5, 0.5, 3.0, c0, c1, w0, w1, tree, branches, rivers), hands)
}

fn main() {
    let sol = solve_preflop(&PreflopConfig { iterations: 300, ..PreflopConfig::default() }).expect("preflop");
    for spot in spots(&sol) {
        let (mut core, hands) = core_for(&spot);
        let mut stops: Vec<(f64, u32, f64, f64, Vec<f64>)> = vec![];
        let (mut seconds, mut checks, mut n_checks) = (0.0, 0.0, 0);
        loop {
            let t = Instant::now();
            core.step_iterations(5);
            seconds += t.elapsed().as_secs_f64();
            let t = Instant::now();
            let pct = core.compute_best_response().2 / spot.pot_bb * 100.0;
            checks += t.elapsed().as_secs_f64();
            n_checks += 1;
            while stops.len() < STOPS.len() && pct <= STOPS[stops.len()] {
                stops.push((STOPS[stops.len()], core.iteration(), seconds, pct, core.avg_turn_strategy_for_node(0)));
            }
            if pct <= REFERENCE || core.iteration() >= 1500 {
                println!("\n{} | {hands} hands | reference {pct:.3}% after {} passes | {:.0} ms a pass, {:.0} ms a check", spot.name, core.iteration(), seconds * 1e3 / f64::from(core.iteration()), checks * 1e3 / f64::from(n_checks));
                break;
            }
        }
        let evs = core.action_evs_for_node(0);
        let best = core.avg_turn_strategy_for_node(0);
        let actions = best.len() / hands;
        for (stop, passes, secs, pct, mix) in &stops {
            let (mut lost, mut moved) = (0.0, 0.0);
            for h in 0..hands {
                let w = core.oop_prior[h];
                let ev = |a: usize| evs[a * hands + h];
                if w <= 0.0 || (0..actions).any(|a| !ev(a).is_finite()) {
                    continue;
                }
                let top = (0..actions).map(ev).fold(f64::MIN, f64::max);
                lost += w * (top - (0..actions).map(|a| mix[a * hands + h] * ev(a)).sum::<f64>());
                moved += w * 0.5 * (0..actions).map(|a| (mix[a * hands + h] - best[a * hands + h]).abs()).sum::<f64>();
            }
            println!("  stop {stop:>3}% | {passes:>4} passes | {secs:>5.1} s | really {pct:.2}% | first decision gives up {:.3}% | mix differs {:.1}%", lost / spot.pot_bb * 100.0, moved * 100.0);
        }
    }
}
