//! What each hand really collects after the flop, for the preflop solver's pot shares (`pot_share.rs`).
//!
//! The preflop solver shares a pot that reaches a flop by equity plus a correction per seat, raiser and
//! hand. This example measures what the correction should be with the app's own flop solver: it solves the preflop tree, takes
//! the two ranges of a story (who raised, who called), solves a set of random flops, and writes for
//! every hand class the equity it had and the share of the pot it collected, in both seats. Hands
//! outside a range are valued too, against the range they would meet.
//!
//!   cargo run --release --manifest-path src-tauri/Cargo.toml --example realization_check -- \
//!     --model src-tauri/resources/models/C4_split_1024x3_int8.onnx --flops 24 --out realization.tsv

use riverline_desktop_lib::onnx_slot::TractTurnOracle;
use riverline_solver::eval::evaluate_seven_codes;
use riverline_solver::flop::{FlopNeuralSolverCore, TrainedBox};
use riverline_solver::pot_share::PotShare;
use riverline_solver::preflop::{solve_preflop, PreflopConfig, PreflopSolution};
use riverline_solver::pushfold::HAND_CLASS_LABELS;
use riverline_solver::turn::{build_street_tree_min_spr, GOLDEN_V2_MIN_LEAF_SPR};
use std::fmt::Write as _;
use std::path::Path;
use std::time::Instant;

/// A caller in position between the blinds and the raiser. The solved tree hardly ever calls there, so
/// its own range would say nothing; this one is written by hand and only used by `co_btn_call`.
const COLD_CALLS: &str = "JJ TT 99 88 77 66 55 44 33 22 AQs AJs ATs A9s A5s KQs KJs KTs QJs QTs JTs T9s 98s 87s 76s AQo";

struct Story {
    name: &'static str,
    /// Weight per hand class, the player out of position first.
    ranges: [Vec<f64>; 2],
    /// The seat (0 or 1) of the player who raised last.
    raiser: usize,
    pot_bb: f64,
    stack_bb: f64,
}

fn class_index(c0: u8, c1: u8) -> usize {
    const R: &[u8; 13] = b"23456789TJQKA";
    let (hi, lo) = ((c0 / 4).max(c1 / 4), (c0 / 4).min(c1 / 4));
    let mut label = format!("{}{}", R[hi as usize] as char, R[lo as usize] as char);
    if hi != lo {
        label.push(if c0 % 4 == c1 % 4 { 's' } else { 'o' });
    }
    HAND_CLASS_LABELS.iter().position(|l| *l == label).expect("class")
}

fn stories(sol: &PreflopSolution, limp_sol: &PreflopSolution) -> Vec<Story> {
    let taken = |s: &PreflopSolution, history: &str, action: usize| -> Vec<f64> {
        let mix = s.mix_at(history).unwrap_or_else(|| panic!("no node at '{history}'"));
        mix.freq[action].to_vec()
    };
    let both = |a: Vec<f64>, b: Vec<f64>| -> Vec<f64> { a.iter().zip(&b).map(|(x, y)| x * y).collect() };
    let cold: Vec<f64> = HAND_CLASS_LABELS.iter().map(|l| f64::from(u8::from(COLD_CALLS.split(' ').any(|c| c == *l)))).collect();
    // Actions are listed fold, call, raise; an open is the second of fold and raise.
    let single = || [taken(sol, "f-f-f-r2.5-f", 1), taken(sol, "f-f-f", 1)];
    let sb_limp = taken(limp_sol, "f-f-f-f", 1);
    let bb_check = taken(limp_sol, "f-f-f-f-c", 0);
    vec![
        Story { name: "btn_bb_call", ranges: single(), raiser: 1, pot_bb: 5.5, stack_bb: 97.5 },
        // The same two ranges with other stacks: how much the depth matters.
        Story { name: "btn_bb_30", ranges: single(), raiser: 1, pot_bb: 5.5, stack_bb: 27.5 },
        Story { name: "btn_bb_140", ranges: single(), raiser: 1, pot_bb: 5.5, stack_bb: 137.5 },
        Story { name: "co_btn_call", ranges: [taken(sol, "f-f", 1), cold], raiser: 0, pot_bb: 6.5, stack_bb: 97.5 },
        Story {
            name: "btn_sb_3bet",
            ranges: [taken(sol, "f-f-f-r2.5", 2), both(taken(sol, "f-f-f", 1), taken(sol, "f-f-f-r2.5-r10-f", 1))],
            raiser: 0, pot_bb: 21.0, stack_bb: 90.0,
        },
        Story {
            name: "co_btn_3bet",
            ranges: [both(taken(sol, "f-f", 1), taken(sol, "f-f-r2.5-r7.5-f-f", 1)), taken(sol, "f-f-r2.5", 2)],
            raiser: 1, pot_bb: 16.5, stack_bb: 92.5,
        },
        Story {
            name: "btn_bb_3bet_40",
            ranges: [taken(sol, "f-f-f-r2.5-f", 2), both(taken(sol, "f-f-f", 1), taken(sol, "f-f-f-r2.5-f-r10", 1))],
            raiser: 0, pot_bb: 20.5, stack_bb: 30.0,
        },
        Story {
            name: "sb_bb_limp",
            ranges: [sb_limp, bb_check],
            raiser: 2, // nobody raised preflop
            pot_bb: 2.0, stack_bb: 99.0,
        },
    ]
}

/// Equity of every hand against `opp`, and the weight of the hands it can meet.
fn equities(board: [u8; 3], c0: &[u8], c1: &[u8], opp: &[f64]) -> Vec<(f64, f64)> {
    let r = c0.len();
    let (mut won, mut met) = (vec![0.0f64; r], vec![0.0f64; r]);
    let mut order: Vec<(u64, usize)> = Vec::with_capacity(r);
    for t in 0..52u8 {
        for v in t + 1..52u8 {
            if board.contains(&t) || board.contains(&v) {
                continue;
            }
            order.clear();
            for i in 0..r {
                if c0[i] != t && c0[i] != v && c1[i] != t && c1[i] != v {
                    order.push((evaluate_seven_codes([c0[i], c1[i], board[0], board[1], board[2], t, v]), i));
                }
            }
            order.sort_unstable();
            // Weight below the current score, all of it, and what holds each card.
            let tally = |from: usize, to: usize, sum: &mut f64, card: &mut [f64; 52], order: &[(u64, usize)]| {
                for &(_, i) in &order[from..to] {
                    *sum += opp[i];
                    card[c0[i] as usize] += opp[i];
                    card[c1[i] as usize] += opp[i];
                }
            };
            let (mut all, mut all_card) = (0.0, [0.0f64; 52]);
            tally(0, order.len(), &mut all, &mut all_card, &order);
            let (mut below, mut below_card) = (0.0, [0.0f64; 52]);
            let mut start = 0;
            while start < order.len() {
                let mut end = start + 1;
                while end < order.len() && order[end].0 == order[start].0 {
                    end += 1;
                }
                let (mut same, mut same_card) = (0.0, [0.0f64; 52]);
                tally(start, end, &mut same, &mut same_card, &order);
                for &(_, i) in &order[start..end] {
                    let (a, b) = (c0[i] as usize, c1[i] as usize);
                    met[i] += all - all_card[a] - all_card[b] + opp[i];
                    won[i] += below - below_card[a] - below_card[b] + 0.5 * (same - same_card[a] - same_card[b] + opp[i]);
                }
                below += same;
                for c in 0..52 {
                    below_card[c] += same_card[c];
                }
                start = end;
            }
        }
    }
    (0..r).map(|i| if met[i] > 0.0 { (won[i] / met[i], met[i]) } else { (0.0, 0.0) }).collect()
}

/// Weight of `w` that a hand can meet: everything that shares no card with it.
fn meets(c0: &[u8], c1: &[u8], w: &[f64]) -> Vec<f64> {
    let (mut sum, mut card) = (0.0, [0.0f64; 52]);
    for i in 0..w.len() {
        sum += w[i];
        card[c0[i] as usize] += w[i];
        card[c1[i] as usize] += w[i];
    }
    (0..w.len()).map(|i| sum - card[c0[i] as usize] - card[c1[i] as usize] + w[i]).collect()
}

/// Sums over flops for one seat of one story.
#[derive(Clone, Copy, Default)]
struct Sum {
    weight: f64,
    equity: f64,
    share: f64,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut model, mut out) = (String::new(), String::from("realization.tsv"));
    let (mut nflops, mut iters, mut only) = (24usize, 60u32, String::new());
    let (mut seed0, mut trace, mut threads) = (7u64, 1e-4, 1usize);
    let cfg = PreflopConfig { share: Some(PotShare::measured()), three_way: true, iterations: 100, ..PreflopConfig::default() };
    let limp_cfg = PreflopConfig { share: Some(PotShare::measured()), allow_limp: true, three_way: false, iterations: 200, ..PreflopConfig::default() };
    let mut i = 1;
    while i < args.len() {
        let flag = args[i].clone();
        let mut next = || { i += 1; args[i].clone() };
        match flag.as_str() {
            "--model" => model = next(),
            "--out" => out = next(),
            "--flops" => nflops = next().parse().unwrap(),
            "--iters" => iters = next().parse().unwrap(),
            "--story" => only = next(),
            "--trace" => trace = next().parse().unwrap(),
            "--seed" => seed0 = next().parse().unwrap(),
            "--threads" => threads = next().parse::<usize>().unwrap().max(1),
            other => { eprintln!("unknown flag {other}"); std::process::exit(1); }
        }
        i += 1;
    }
    // Load once to validate the model path up front; each worker thread loads its own oracle
    // instance so SplitParts' per-board cache never thrashes or serializes across threads.
    let _probe = TractTurnOracle::from_path(Path::new(&model), None).expect("load model");
    drop(_probe);
    let sol = solve_preflop(&cfg).expect("preflop solve");
    let limp_sol = solve_preflop(&limp_cfg).expect("limp preflop solve");
    eprintln!("preflop solved, exploitability {:.4} bb (limp {:.4} bb)", sol.exploitability_bb, limp_sol.exploitability_bb);
    let mut text = String::from("story\tseat\traiser\tclass\tin_range\tequity\tshare\n");
    for story in stories(&sol, &limp_sol).iter().filter(|s| only.is_empty() || s.name == only) {
        let t0 = Instant::now();
        // A fixed sequence, so every story and every round meets the same flops.
        let mut seed = seed0;
        let mut draw = |n: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            ((seed >> 33) % n) as u8
        };
        let mut boards = Vec::with_capacity(nflops);
        for _ in 0..nflops {
            let mut board = [0u8; 3];
            let mut n = 0;
            while n < 3 {
                let c = draw(52);
                if !board[..n].contains(&c) {
                    board[n] = c;
                    n += 1;
                }
            }
            boards.push(board);
        }
        let parts: Vec<Vec<[Sum; 169]>> = std::thread::scope(|scope| {
            let chunk = boards.len().div_ceil(threads).max(1);
            let handles: Vec<_> = boards
                .chunks(chunk)
                .map(|slice| {
                    let model_path = model.as_str();
                    scope.spawn(move || {
                        let oracle = TractTurnOracle::from_path(Path::new(model_path), None).expect("worker load model");
                        let mut local = vec![[Sum::default(); 169]; 2];
                        for &board in slice {
                            let (mut c0, mut c1, mut class) = (Vec::new(), Vec::new(), Vec::new());
                            let mut w = [Vec::new(), Vec::new()];
                            for a in 0..52u8 {
                                for b in a + 1..52u8 {
                                    if board.contains(&a) || board.contains(&b) {
                                        continue;
                                    }
                                    let h = class_index(a, b);
                                    c0.push(a);
                                    c1.push(b);
                                    class.push(h);
                                    for seat in 0..2 {
                                        w[seat].push(story.ranges[seat][h].max(trace));
                                    }
                                }
                            }
                            for range in &mut w {
                                let sum: f64 = range.iter().sum();
                                range.iter_mut().for_each(|v| *v /= sum);
                            }
                            let nodes = build_street_tree_min_spr(story.pot_bb, story.stack_bb, &[0.33, 0.75, 1.25], &[1.0], 1, true, GOLDEN_V2_MIN_LEAF_SPR);
                            let mut core = FlopNeuralSolverCore::new(board, story.pot_bb, story.stack_bb, 0.0, 0.0, c0.clone(), c1.clone(), w[0].clone(), w[1].clone(), nodes);
                            if let Some(meta) = oracle.metadata() {
                                core.set_trained_box(Some(TrainedBox { pot_min: meta.trained_pot_min, pot_max: meta.trained_pot_max, spr_min: meta.trained_spr_min, spr_max: meta.trained_spr_max }));
                                core.set_ood_threshold(meta.ood_threshold);
                                core.set_rake_supported(!meta.rake_free);
                            }
                            core.step_iterations(iters, &oracle).expect("flop solve");
                            core.evaluate_average(&oracle).expect("values");
                            let r = c0.len();
                            let best = |node: usize| -> Vec<f64> {
                                let (values, mix) = (core.action_values_for_node(node).expect("values"), core.avg_strategy_for_node(node));
                                (0..r).map(|h| (0..mix.len() / r).map(|a| mix[a * r + h] * values[a * r + h]).sum()).collect()
                            };
                            let mut worth = [best(0), vec![0.0; r]];
                            let first = core.avg_strategy_for_node(0);
                            let all = meets(&c0, &c1, &w[0]);
                            for (a, &child) in core.nodes[0].action_next.clone().iter().enumerate() {
                                let taken: Vec<f64> = (0..r).map(|h| w[0][h] * first[a * r + h]).collect();
                                let met = meets(&c0, &c1, &taken);
                                let value = best(child as usize);
                                for h in (0..r).filter(|&h| met[h] > 1e-12 && !value[h].is_nan()) {
                                    worth[1][h] += met[h] / all[h].max(1e-12) * value[h];
                                }
                            }
                            for seat in 0..2 {
                                let eq = equities(board, &c0, &c1, &w[1 - seat]);
                                for h in 0..r {
                                    let sum = &mut local[seat][class[h]];
                                    sum.weight += eq[h].1;
                                    sum.equity += eq[h].1 * eq[h].0;
                                    sum.share += eq[h].1 * worth[seat][h] / story.pot_bb;
                                }
                            }
                        }
                        local
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().expect("realization worker")).collect()
        });
        let mut sums = vec![[Sum::default(); 169]; 2];
        for part in parts {
            for seat in 0..2 {
                for h in 0..169 {
                    sums[seat][h].weight += part[seat][h].weight;
                    sums[seat][h].equity += part[seat][h].equity;
                    sums[seat][h].share += part[seat][h].share;
                }
            }
        }
        for seat in 0..2 {
            let (mut eq, mut share, mut mass) = (0.0, 0.0, 0.0);
            for h in 0..169 {
                let s = sums[seat][h];
                let held = story.ranges[seat][h];
                eq += held * s.equity;
                share += held * s.share;
                mass += held * s.weight;
                let raiser_col: i8 = if story.raiser == 2 { -1 } else if story.raiser == seat { 1 } else { 0 };
                writeln!(text, "{}\t{seat}\t{raiser_col}\t{}\t{held:.4}\t{:.5}\t{:.5}", story.name, HAND_CLASS_LABELS[h], s.equity / s.weight, s.share / s.weight).unwrap();
            }
            println!("{} seat {seat}{}: equity {:.3}, share {:.3}, realizes {:.3}", story.name, if story.raiser == seat { " (raiser)" } else { "" }, eq / mass, share / mass, share / eq);
        }
        eprintln!("{}: {nflops} flops in {:.0} s", story.name, t0.elapsed().as_secs_f64());
        std::fs::write(&out, &text).expect("write");
    }
}
