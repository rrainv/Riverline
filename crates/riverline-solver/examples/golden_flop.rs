//! Native Rust 3-Street Exact Golden Flop Solver & Locked-Flop Regret Evaluator (`golden_v1`).
//! Zero external dependencies — parallelizes across the 49 turn branches via `std::thread::scope`.
//!
//! Uses the EXACT same `golden_v1` bet abstraction (`66% + All-in, raise_cap = 1`) as `datagen.rs`
//! so Step 6 Go/No-Go measures pure neural-leaf quality with zero tree-mismatch error.
//!
//! Usage (on Desktop Ryzen 7 5700X, 32 GB RAM):
//!   # 1. Solve Golden Flop #0 (As 7d 2c) exactly and score both honest baselines (`pure_equity` + `equity_realization`):
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example golden_flop -- \
//!     --flop 0 --iters 150 --threads 14 --out-dir data/golden_flops
//!
//!   # 2. Score a neural-leaf Flop strategy file (e.g. produced by our GTX 1660 Super MLP):
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example golden_flop -- \
//!     --flop 0 --iters 150 --threads 14 --lock-strategy data/golden_flops/mlp_flop0_strat.txt

use riverline_solver::eval::evaluate_seven_codes;
use riverline_solver::river::RiverNodeFlat;
use riverline_solver::turn::{
    build_street_tree, build_street_tree_min_spr, RiverBranchSpec, TurnSolverCore, GOLDEN_V2_MIN_LEAF_SPR,
};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

struct GoldenFlopSpec {
    name: &'static str,
    board: [&'static str; 3],
    pot_bb: f64,
    eff_stack_bb: f64,
}

const GOLDEN_FLOPS: &[GoldenFlopSpec] = &[
    GoldenFlopSpec { name: "dry_a72r",       board: ["As", "7d", "2c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "wet_jt7tt",      board: ["Js", "Ts", "7d"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "paired_kk4r",    board: ["Ks", "Kd", "4c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "mono_q83h",      board: ["Qh", "8h", "3h"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "low_876r",       board: ["8s", "7d", "6c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "broadway_kq9tt", board: ["Ks", "Qs", "9c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "mid_952tt",      board: ["9h", "5h", "2c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "paired_tt3r",    board: ["Ts", "Td", "3c"], pot_bb: 12.0, eff_stack_bb: 42.0 },
    GoldenFlopSpec { name: "short_a72r_spr1",board: ["As", "7d", "2c"], pot_bb: 18.0, eff_stack_bb: 18.0 },
    GoldenFlopSpec { name: "short_jt7tt_spr1",board: ["Js", "Ts", "7d"], pot_bb: 18.0, eff_stack_bb: 18.0 },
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

/// Compact realistic 3BP-like range pair (R ~ 180 combos, fits cleanly in ~6-10 GB RAM for 3-street exact).
fn build_compact_ranges(board: [u8; 3]) -> (Vec<u8>, Vec<u8>, Vec<f64>, Vec<f64>) {
    let mut blocked = [false; 52];
    for &b in &board { blocked[b as usize] = true; }
    let mut c0s = Vec::new();
    let mut c1s = Vec::new();
    let mut oop_w = Vec::new();
    let mut ip_w = Vec::new();

    for c0 in 0..52u8 {
        if blocked[c0 as usize] { continue; }
        for c1 in (c0 + 1)..52u8 {
            if blocked[c1 as usize] { continue; }
            let r0 = c0 / 4;
            let r1 = c1 / 4;
            let hi = r0.max(r1);
            let lo = r0.min(r1);
            let suited = (c0 % 4) == (c1 % 4);
            let pair = r0 == r1;

            // OOP (3-bettor): pairs 77+, broadways suited, AK/AQo, A5s/A4s, KQs, QJs, JTs, T9s, 98s
            let in_oop = (pair && hi >= 5)
                || (suited && hi == 12 && (lo >= 8 || lo == 3 || lo == 2))
                || (suited && hi >= 8 && lo >= 7)
                || (suited && hi == lo + 1 && hi >= 6)
                || (!suited && hi == 12 && lo >= 10);

            // IP (3-bet caller): pairs 66-QQ, AQs-ATs, KQs-KTs, QJs-QTs, JTs, T9s, 98s, 87s, 76s, AQo, KQo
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
    for v in &mut oop_w { *v /= oop_sum; }
    for v in &mut ip_w { *v /= ip_sum; }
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

struct TurnBranchHolder {
    turn_to_flop_idx: Vec<usize>,
    flop_commit: f64,
    core: TurnSolverCore,
}

struct ExactFlopSolver {
    r_flop: usize,
    pot_bb: f64,
    flop_card0: Vec<u8>,
    flop_card1: Vec<u8>,
    oop_prior: Vec<f64>,
    ip_prior: Vec<f64>,
    flop_nodes: Vec<RiverNodeFlat>,
    // Per flop_node_id -> 49 TurnBranchHolders (empty unless non-all-in showdown leaf)
    turn_branches: Vec<Vec<TurnBranchHolder>>,
    // Flop-level DCFR state (f64)
    regrets: Vec<Vec<f64>>,
    cum_strat: Vec<Vec<f64>>,
    sigma: Vec<Vec<f64>>,
    // Optional locked strategy per flop node
    locked_strat: Vec<Option<Vec<f64>>>,
    threads: usize,
}

impl ExactFlopSolver {
    #[allow(clippy::too_many_arguments)]
    fn new(
        board: [u8; 3],
        pot_bb: f64,
        eff_stack_bb: f64,
        flop_card0: Vec<u8>,
        flop_card1: Vec<u8>,
        oop_prior: Vec<f64>,
        ip_prior: Vec<f64>,
        abstraction: &str,
        threads: usize,
    ) -> Self {
        let r_flop = flop_card0.len();
        let (bet_pcts, raise_pcts, raise_cap) = abstraction_params(abstraction);
        let min_leaf_spr = if abstraction == "golden_v2" { GOLDEN_V2_MIN_LEAF_SPR } else { 0.0 };
        let flop_nodes = build_street_tree_min_spr(pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, true, min_leaf_spr);

        let mut blocked3 = [false; 52];
        for &b in &board { blocked3[b as usize] = true; }
        let turn_cards: Vec<u8> = (0..52u8).filter(|&c| !blocked3[c as usize]).collect();

        let n_flop = flop_nodes.len();
        let mut regrets = Vec::with_capacity(n_flop);
        let mut cum_strat = Vec::with_capacity(n_flop);
        let mut sigma = Vec::with_capacity(n_flop);
        let mut turn_branches: Vec<Vec<TurnBranchHolder>> = (0..n_flop).map(|_| Vec::new()).collect();

        for (id, node) in flop_nodes.iter().enumerate() {
            if node.is_terminal {
                regrets.push(Vec::new());
                cum_strat.push(Vec::new());
                sigma.push(Vec::new());
                if node.terminal_reason == 1 {
                    let flop_commit = node.invest0;
                    let rem_stack = (eff_stack_bb - flop_commit).max(0.0);
                    let pot_at_turn = pot_bb + flop_commit * 2.0;
                    // Build all 49 TurnSolverCores in parallel
                    let built: Vec<Option<TurnBranchHolder>> = (0..turn_cards.len()).map(|_| None).collect();
                    let built_mx = std::sync::Mutex::new(built);
                    let next_t = AtomicUsize::new(0);

                    std::thread::scope(|s| {
                        for _ in 0..threads.max(1) {
                            s.spawn(|| {
                                loop {
                                    let ti = next_t.fetch_add(1, Ordering::Relaxed);
                                    if ti >= turn_cards.len() { break; }
                                    let tc = turn_cards[ti];
                                    let mut t_c0 = Vec::with_capacity(r_flop);
                                    let mut t_c1 = Vec::with_capacity(r_flop);
                                    let mut t_oop = Vec::with_capacity(r_flop);
                                    let mut t_ip = Vec::with_capacity(r_flop);
                                    let mut turn_to_flop = Vec::with_capacity(r_flop);
                                    for fi in 0..r_flop {
                                        if flop_card0[fi] == tc || flop_card1[fi] == tc { continue; }
                                        turn_to_flop.push(fi);
                                        t_c0.push(flop_card0[fi]);
                                        t_c1.push(flop_card1[fi]);
                                        t_oop.push(oop_prior[fi]);
                                        t_ip.push(ip_prior[fi]);
                                    }
                                    let r_turn = t_c0.len();
                                    let turn_nodes = if rem_stack > 0.05 {
                                        build_street_tree(pot_at_turn, rem_stack, bet_pcts, raise_pcts, raise_cap, true)
                                    } else {
                                        vec![RiverNodeFlat {
                                            is_terminal: true, player: 0, terminal_reason: 1,
                                            invest0: 0.0, invest1: 0.0, action_next: Vec::new(),
                                        }]
                                    };
                                    let mut r_branches = Vec::with_capacity(48);
                                    for rc in 0..52u8 {
                                        if blocked3[rc as usize] || rc == tc { continue; }
                                        let mut entries: Vec<(u64, usize, u8, u8)> = Vec::with_capacity(r_turn);
                                        for t_idx in 0..r_turn {
                                            let a = t_c0[t_idx];
                                            let b = t_c1[t_idx];
                                            if a == rc || b == rc { continue; }
                                            let sc = evaluate_seven_codes([a, b, board[0], board[1], board[2], tc, rc]);
                                            entries.push((sc, t_idx, a, b));
                                        }
                                        entries.sort_unstable_by_key(|e| e.0);
                                        let rb = entries.len();
                                        let mut b_c0 = Vec::with_capacity(rb);
                                        let mut b_c1 = Vec::with_capacity(rb);
                                        let mut b_map = Vec::with_capacity(rb);
                                        let mut starts = Vec::new();
                                        let mut ends = Vec::new();
                                        for &(_, t_idx, a, b) in &entries {
                                            b_c0.push(a); b_c1.push(b); b_map.push(t_idx);
                                        }
                                        let mut cur = 0;
                                        while cur < rb {
                                            let mut end = cur + 1;
                                            while end < rb && entries[end].0 == entries[cur].0 { end += 1; }
                                            starts.push(cur); ends.push(end); cur = end;
                                        }
                                        r_branches.push(RiverBranchSpec {
                                            river_card: rc,
                                            weight: 1.0, card0: b_c0, card1: b_c1,
                                            river_to_turn_idx: b_map, bucket_starts: starts, bucket_ends: ends,
                                            iso_perms: Vec::new(), iso_cards: Vec::new(), groups: None,
                                        });
                                    }
                                    let mut tmpl: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = vec![None; turn_nodes.len()];
                                    for (tid, tn) in turn_nodes.iter().enumerate() {
                                        if tn.is_terminal && tn.terminal_reason == 1 {
                                            let t_commit = tn.invest0;
                                            let r_rem = (rem_stack - t_commit).max(0.0);
                                            if r_rem > 0.05 {
                                                let pot_r = pot_at_turn + t_commit * 2.0;
                                                let r_nodes = build_street_tree(pot_r, r_rem, bet_pcts, raise_pcts, raise_cap, true);
                                                tmpl[tid] = Some((pot_r, t_commit, r_nodes));
                                            }
                                        }
                                    }
                                    let core = TurnSolverCore::new(
                                        pot_at_turn, 0.0, 0.0, 1.5, 0.0, 2.0,
                                        t_c0, t_c1, t_oop, t_ip, turn_nodes, r_branches, tmpl,
                                    );
                                    built_mx.lock().unwrap()[ti] = Some(TurnBranchHolder {
                                        turn_to_flop_idx: turn_to_flop,
                                        flop_commit,
                                        core,
                                    });
                                }
                            });
                        }
                    });
                    turn_branches[id] = built_mx.into_inner().unwrap().into_iter().map(|x| x.unwrap()).collect();
                }
            } else {
                let len = node.action_next.len() * r_flop;
                regrets.push(vec![0.0; len]);
                cum_strat.push(vec![0.0; len]);
                sigma.push(vec![0.0; len]);
            }
        }

        Self {
            r_flop,
            pot_bb,
            flop_card0,
            flop_card1,
            oop_prior,
            ip_prior,
            flop_nodes,
            turn_branches,
            regrets,
            cum_strat,
            sigma,
            locked_strat: vec![None; n_flop],
            threads: threads.max(1),
        }
    }

    fn eval_flop_fold(&self, node: &RiverNodeFlat, traverser: u8, opp_reach: &[f64]) -> Vec<f64> {
        // Exact 3-street chance-node survival factor: (45/49)*(44/48) for every disjoint pair
        let chance_scale = (45.0 / 49.0) * (44.0 / 48.0);
        let payoff = if node.player == 0 {
            if traverser == 0 { -node.invest0 } else { self.pot_bb + node.invest0 }
        } else if traverser == 0 {
            self.pot_bb + node.invest1
        } else {
            -node.invest1
        } * chance_scale;

        let mut card_sum = [0.0f64; 52];
        let mut total_x = 0.0;
        for j in 0..self.r_flop {
            let x = opp_reach[j];
            if x == 0.0 { continue; }
            total_x += x;
            card_sum[self.flop_card0[j] as usize] += x;
            card_sum[self.flop_card1[j] as usize] += x;
        }
        let mut out = vec![0.0; self.r_flop];
        for i in 0..self.r_flop {
            let vo = total_x - card_sum[self.flop_card0[i] as usize] - card_sum[self.flop_card1[i] as usize] + opp_reach[i];
            out[i] = payoff * vo;
        }
        out
    }

    fn traverse_flop_leaf_parallel(
        &mut self,
        leaf_id: usize,
        traverser: u8,
        own_reach: &[f64],
        opp_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
        eval_avg_only: bool,
    ) -> Vec<f64> {
        let branches = &mut self.turn_branches[leaf_id];
        let n_turns = branches.len() as f64;
        let inv_turns = 1.0 / n_turns;
        let r_flop = self.r_flop;
        let flop_commit = branches[0].flop_commit;
        let fc0 = &self.flop_card0;
        let fc1 = &self.flop_card1;

        // Parallelize across the 49 independent TurnBranchHolders
        let per_branch_out: Vec<Vec<f64>> = std::thread::scope(|s| {
            let chunk_size = (branches.len() + self.threads - 1) / self.threads;
            let mut handles = Vec::new();
            for chunk in branches.chunks_mut(chunk_size.max(1)) {
                handles.push(s.spawn(move || {
                    let mut local = vec![0.0f64; r_flop];
                    for holder in chunk.iter_mut() {
                        let rt = holder.turn_to_flop_idx.len();
                        let mut own_t = vec![0.0f64; rt];
                        let mut opp_t = vec![0.0f64; rt];
                        for ti in 0..rt {
                            let fi = holder.turn_to_flop_idx[ti];
                            own_t[ti] = own_reach[fi];
                            opp_t[ti] = opp_reach[fi];
                        }
                        let cfv_t = if eval_avg_only {
                            holder.core.eval_avg_turn_root(traverser, &opp_t)
                        } else {
                            let mut v = vec![0.0f64; rt];
                            holder.core.traverse_turn_step(
                                traverser, &own_t, &opp_t, pos_disc, neg_disc, strat_weight, &mut v,
                            );
                            v
                        };
                        for ti in 0..rt {
                            local[holder.turn_to_flop_idx[ti]] += cfv_t[ti] * inv_turns;
                        }
                    }
                    local
                }));
            }
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });

        let mut out = vec![0.0f64; r_flop];
        for partial in per_branch_out {
            for i in 0..r_flop { out[i] += partial[i]; }
        }

        // Shift origin from start-of-turn to start-of-flop by subtracting flop_commit * exact chance-scaled valid_opp
        if flop_commit > 0.0 {
            let chance_scale = (45.0 / 49.0) * (44.0 / 48.0);
            let mut card_sum = [0.0f64; 52];
            let mut total_x = 0.0;
            for j in 0..r_flop {
                let x = opp_reach[j];
                if x == 0.0 { continue; }
                total_x += x;
                card_sum[fc0[j] as usize] += x;
                card_sum[fc1[j] as usize] += x;
            }
            for i in 0..r_flop {
                let vo = total_x - card_sum[fc0[i] as usize] - card_sum[fc1[i] as usize] + opp_reach[i];
                out[i] -= flop_commit * chance_scale * vo;
            }
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn traverse_flop(
        &mut self,
        node_id: usize,
        traverser: u8,
        own_reach: &[f64],
        opp_reach: &[f64],
        pos_disc: f64,
        neg_disc: f64,
        strat_weight: f64,
    ) -> Vec<f64> {
        let node = self.flop_nodes[node_id].clone();
        if node.is_terminal {
            if node.terminal_reason == 0 {
                return self.eval_flop_fold(&node, traverser, opp_reach);
            }
            return self.traverse_flop_leaf_parallel(
                node_id, traverser, own_reach, opp_reach, pos_disc, neg_disc, strat_weight, false,
            );
        }

        let r = self.r_flop;
        let na = node.action_next.len();
        let is_locked = self.locked_strat[node_id].is_some();
        if let Some(ref locked) = self.locked_strat[node_id] {
            self.sigma[node_id].copy_from_slice(locked);
        } else {
            let uniform = 1.0 / (na as f64);
            let reg = &self.regrets[node_id];
            let sig = &mut self.sigma[node_id];
            for i in 0..r {
                let mut pos_sum = 0.0;
                for a in 0..na { let v = reg[a * r + i]; if v > 0.0 { pos_sum += v; } }
                if pos_sum < f64::MIN_POSITIVE {
                    for a in 0..na { sig[a * r + i] = uniform; }
                } else {
                    let inv = 1.0 / pos_sum;
                    for a in 0..na { let v = reg[a * r + i]; sig[a * r + i] = if v > 0.0 { v * inv } else { 0.0 }; }
                }
            }
        }

        let sig_snap = self.sigma[node_id].clone();
        if node.player == traverser {
            let mut out = vec![0.0; r];
            let mut action_cfvs = Vec::with_capacity(na);
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                let mut next_own = vec![0.0; r];
                for i in 0..r {
                    let s = sig_snap[base + i];
                    next_own[i] = own_reach[i] * s;
                    self.cum_strat[node_id][base + i] += strat_weight * next_own[i];
                }
                let child_cfv = self.traverse_flop(child_id, traverser, &next_own, opp_reach, pos_disc, neg_disc, strat_weight);
                for i in 0..r { out[i] += sig_snap[base + i] * child_cfv[i]; }
                action_cfvs.push(child_cfv);
            }
            if !is_locked {
                let reg = &mut self.regrets[node_id];
                for (a, child_cfv) in action_cfvs.iter().enumerate() {
                    let base = a * r;
                    for i in 0..r {
                        let prev = reg[base + i];
                        let disc = if prev >= 0.0 { prev * pos_disc } else { prev * neg_disc };
                        reg[base + i] = disc + (child_cfv[i] - out[i]);
                    }
                }
            }
            out
        } else {
            let mut out = vec![0.0; r];
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                let mut next_opp = vec![0.0; r];
                for j in 0..r { next_opp[j] = opp_reach[j] * sig_snap[base + j]; }
                let child_cfv = self.traverse_flop(child_id, traverser, own_reach, &next_opp, pos_disc, neg_disc, strat_weight);
                for i in 0..r { out[i] += child_cfv[i]; }
            }
            out
        }
    }

    fn avg_flop_strategy(&self, node_id: usize) -> Vec<f64> {
        if let Some(ref locked) = self.locked_strat[node_id] {
            return locked.clone();
        }
        let na = self.flop_nodes[node_id].action_next.len();
        let r = self.r_flop;
        let cum = &self.cum_strat[node_id];
        let mut avg = vec![0.0; na * r];
        let uniform = 1.0 / (na as f64);
        for i in 0..r {
            let mut sum = 0.0;
            for a in 0..na { sum += cum[a * r + i]; }
            if sum < f64::MIN_POSITIVE {
                for a in 0..na { avg[a * r + i] = uniform; }
            } else {
                let inv = 1.0 / sum;
                for a in 0..na { avg[a * r + i] = cum[a * r + i] * inv; }
            }
        }
        avg
    }

    fn eval_avg_flop(&mut self, node_id: usize, traverser: u8, opp_reach: &[f64]) -> Vec<f64> {
        let node = self.flop_nodes[node_id].clone();
        if node.is_terminal {
            if node.terminal_reason == 0 {
                return self.eval_flop_fold(&node, traverser, opp_reach);
            }
            return self.traverse_flop_leaf_parallel(node_id, traverser, opp_reach, opp_reach, 1.0, 1.0, 1.0, true);
        }
        let r = self.r_flop;
        let avg = self.avg_flop_strategy(node_id);
        let mut out = vec![0.0; r];
        if node.player == traverser {
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                let ch = self.eval_avg_flop(child_id, traverser, opp_reach);
                for i in 0..r { out[i] += avg[base + i] * ch[i]; }
            }
        } else {
            for (a, &child_id) in node.action_next.iter().enumerate() {
                let base = a * r;
                let mut next_opp = vec![0.0; r];
                for j in 0..r { next_opp[j] = opp_reach[j] * avg[base + j]; }
                let ch = self.eval_avg_flop(child_id, traverser, &next_opp);
                for i in 0..r { out[i] += ch[i]; }
            }
        }
        out
    }

    /// What each action at each flop decision is worth to each hand when both sides otherwise play
    /// the solved strategy. One block per node: `node player actions`, then one line per hand with
    /// `hand weight ev_0 ev_1 ...` (bb from the start of the flop).
    fn dump_action_values(&mut self, node_id: usize, reach: &[Vec<f64>; 2], out: &mut impl Write) {
        let node = self.flop_nodes[node_id].clone();
        if node.is_terminal {
            return;
        }
        let p = node.player as usize;
        let r = self.r_flop;
        let na = node.action_next.len();
        let avg = self.avg_flop_strategy(node_id);
        let chance_scale = (45.0 / 49.0) * (44.0 / 48.0);
        let values: Vec<Vec<f64>> =
            node.action_next.iter().map(|&child| self.eval_avg_flop(child, node.player, &reach[1 - p])).collect();
        writeln!(out, "node {node_id} {p} {na}").unwrap();
        for i in 0..r {
            let mass: f64 = (0..r)
                .filter(|&j| {
                    let (a, b) = (self.flop_card0[i], self.flop_card1[i]);
                    let (c, d) = (self.flop_card0[j], self.flop_card1[j]);
                    a != c && a != d && b != c && b != d
                })
                .map(|j| reach[1 - p][j])
                .sum();
            let weight = reach[p][i] * mass;
            if weight <= 1e-12 {
                continue;
            }
            write!(out, "{i} {weight:.9}").unwrap();
            for v in &values {
                write!(out, " {:.5}", v[i] / (mass * chance_scale)).unwrap();
            }
            writeln!(out).unwrap();
        }
        for (a, &child) in node.action_next.iter().enumerate() {
            let mut next = reach.clone();
            for i in 0..r {
                next[p][i] *= avg[a * r + i];
            }
            self.dump_action_values(child, &next, out);
        }
    }

    fn run(&mut self, iters: u32) -> (f64, f64) {
        let unit = vec![1.0; self.r_flop];
        let oop_p = self.oop_prior.clone();
        let ip_p = self.ip_prior.clone();
        let t0 = Instant::now();
        for t_idx in 1..=iters {
            let t = t_idx as f64;
            let pos_disc = if t_idx == 1 { 1.0 } else { let tm1 = (t - 1.0).powf(1.5); tm1 / (tm1 + 1.0) };
            let neg_disc = if t_idx == 1 { 1.0 } else { 0.5 };
            // Telescoped DCFR average-strategy weight (`t^2`), matching `turn.rs`/`river.rs`/`flop.rs` (F5).
            let strat_weight = t.powf(2.0);
            self.traverse_flop(0, 0, &unit, &ip_p, pos_disc, neg_disc, strat_weight);
            self.traverse_flop(0, 1, &unit, &oop_p, pos_disc, neg_disc, strat_weight);
            if t_idx % 25 == 0 || t_idx == iters {
                println!("  iter {t_idx}/{iters} ({:.1}s)", t0.elapsed().as_secs_f64());
            }
        }
        let oop_cfv = self.eval_avg_flop(0, 0, &ip_p);
        let ip_cfv = self.eval_avg_flop(0, 1, &oop_p);
        // Normalize by exact 3-street chance-scaled Z
        let chance_scale = (45.0 / 49.0) * (44.0 / 48.0);
        let mut z = 0.0;
        for i in 0..self.r_flop {
            if oop_p[i] <= 0.0 { continue; }
            for j in 0..self.r_flop {
                if ip_p[j] <= 0.0 { continue; }
                if self.flop_card0[i] == self.flop_card0[j] || self.flop_card0[i] == self.flop_card1[j]
                    || self.flop_card1[i] == self.flop_card0[j] || self.flop_card1[i] == self.flop_card1[j] { continue; }
                z += oop_p[i] * ip_p[j];
            }
        }
        let z_scaled = z * chance_scale;
        let oop_ev: f64 = (0..self.r_flop).map(|i| oop_p[i] * oop_cfv[i]).sum::<f64>() / z_scaled;
        let ip_ev: f64 = (0..self.r_flop).map(|i| ip_p[i] * ip_cfv[i]).sum::<f64>() / z_scaled;
        (oop_ev, ip_ev)
    }
}

/// Depth-limited Flop baseline solver (pure check-down equity across ALL 1,176 runouts, or equity * fixed realization).
#[allow(clippy::too_many_arguments)]
fn solve_depth_limited_baseline(
    board: [u8; 3],
    pot_bb: f64,
    eff_stack_bb: f64,
    fc0: &[u8],
    fc1: &[u8],
    oop_prior: &[f64],
    ip_prior: &[f64],
    abstraction: &str,
    apply_realization: bool,
    iters: u32,
) -> Vec<Option<Vec<f64>>> {
    let r = fc0.len();
    let (bet_pcts, raise_pcts, raise_cap) = abstraction_params(abstraction);
    let nodes = build_street_tree(pot_bb, eff_stack_bb, bet_pcts, raise_pcts, raise_cap, true);
    let mut blocked3 = [false; 52];
    for &b in &board { blocked3[b as usize] = true; }
    let rem: Vec<u8> = (0..52u8).filter(|&c| !blocked3[c as usize]).collect();

    // Precompute exact all-1,176-runout pairwise win+0.5*tie equity matrix eq[i][j]
    let mut eq_mat = vec![0.0f64; r * r];
    let mut cnt_mat = vec![0u32; r * r];
    for ti in 0..rem.len() {
        let tc = rem[ti];
        for ri in (ti + 1)..rem.len() {
            let rc = rem[ri];
            let mut scores = vec![0u64; r];
            let mut valid = vec![false; r];
            for i in 0..r {
                if fc0[i] == tc || fc1[i] == tc || fc0[i] == rc || fc1[i] == rc { continue; }
                valid[i] = true;
                scores[i] = evaluate_seven_codes([fc0[i], fc1[i], board[0], board[1], board[2], tc, rc]);
            }
            for i in 0..r {
                if !valid[i] { continue; }
                let si = scores[i];
                for j in (i + 1)..r {
                    if !valid[j] { continue; }
                    if fc0[i] == fc0[j] || fc0[i] == fc1[j] || fc1[i] == fc0[j] || fc1[i] == fc1[j] { continue; }
                    let sj = scores[j];
                    cnt_mat[i * r + j] += 1;
                    cnt_mat[j * r + i] += 1;
                    if si > sj { eq_mat[i * r + j] += 1.0; }
                    else if sj > si { eq_mat[j * r + i] += 1.0; }
                    else { eq_mat[i * r + j] += 0.5; eq_mat[j * r + i] += 0.5; }
                }
            }
        }
    }
    for k in 0..(r * r) {
        if cnt_mat[k] > 0 { eq_mat[k] /= cnt_mat[k] as f64; }
    }

    let n = nodes.len();
    let mut reg: Vec<Vec<f64>> = nodes.iter().map(|nd| if nd.is_terminal { vec![] } else { vec![0.0; nd.action_next.len() * r] }).collect();
    let mut cum: Vec<Vec<f64>> = nodes.iter().map(|nd| if nd.is_terminal { vec![] } else { vec![0.0; nd.action_next.len() * r] }).collect();

    fn trav(
        node_id: usize, traverser: u8, own: &[f64], opp: &[f64], pos_d: f64, neg_d: f64, sw: f64,
        pot_bb: f64, r: usize, fc0: &[u8], fc1: &[u8], eq_mat: &[f64], apply_eqr: bool,
        nodes: &[RiverNodeFlat], reg: &mut [Vec<f64>], cum: &mut [Vec<f64>],
    ) -> Vec<f64> {
        let nd = &nodes[node_id];
        if nd.is_terminal {
            let mut out = vec![0.0; r];
            if nd.terminal_reason == 0 {
                let pay = if nd.player == 0 {
                    if traverser == 0 { -nd.invest0 } else { pot_bb + nd.invest0 }
                } else if traverser == 0 { pot_bb + nd.invest1 } else { -nd.invest1 };
                for i in 0..r {
                    let mut vo = 0.0;
                    for j in 0..r {
                        if opp[j] == 0.0 || fc0[i] == fc0[j] || fc0[i] == fc1[j] || fc1[i] == fc0[j] || fc1[i] == fc1[j] { continue; }
                        vo += opp[j];
                    }
                    out[i] = pay * vo;
                }
            } else {
                let tot_pot = pot_bb + nd.invest0 + nd.invest1;
                let commit = nd.invest0;
                let eqr_shift = if apply_eqr { if traverser == 0 { -0.05 * tot_pot } else { 0.05 * tot_pot } } else { 0.0 };
                for i in 0..r {
                    let mut acc = 0.0;
                    for j in 0..r {
                        if opp[j] == 0.0 || fc0[i] == fc0[j] || fc0[i] == fc1[j] || fc1[i] == fc0[j] || fc1[i] == fc1[j] { continue; }
                        acc += opp[j] * (eq_mat[i * r + j] * tot_pot + eqr_shift - commit);
                    }
                    out[i] = acc;
                }
            }
            return out;
        }
        let na = nd.action_next.len();
        let mut sig = vec![0.0; na * r];
        let unif = 1.0 / (na as f64);
        for i in 0..r {
            let mut ps = 0.0;
            for a in 0..na { let v = reg[node_id][a * r + i]; if v > 0.0 { ps += v; } }
            if ps <= 0.0 { for a in 0..na { sig[a * r + i] = unif; } }
            else { for a in 0..na { let v = reg[node_id][a * r + i]; sig[a * r + i] = if v > 0.0 { v / ps } else { 0.0 }; } }
        }
        if nd.player == traverser {
            let mut out = vec![0.0; r];
            let mut acfvs = Vec::with_capacity(na);
            for (a, &ch_id) in nd.action_next.iter().enumerate() {
                let base = a * r;
                let mut next_own = vec![0.0; r];
                for i in 0..r {
                    next_own[i] = own[i] * sig[base + i];
                    cum[node_id][base + i] += sw * next_own[i];
                }
                let cfv = trav(ch_id, traverser, &next_own, opp, pos_d, neg_d, sw, pot_bb, r, fc0, fc1, eq_mat, apply_eqr, nodes, reg, cum);
                for i in 0..r { out[i] += sig[base + i] * cfv[i]; }
                acfvs.push(cfv);
            }
            for (a, cfv) in acfvs.iter().enumerate() {
                let base = a * r;
                for i in 0..r {
                    let prev = reg[node_id][base + i];
                    reg[node_id][base + i] = (if prev >= 0.0 { prev * pos_d } else { prev * neg_d }) + (cfv[i] - out[i]);
                }
            }
            out
        } else {
            let mut out = vec![0.0; r];
            for (a, &ch_id) in nd.action_next.iter().enumerate() {
                let base = a * r;
                let mut next_opp = vec![0.0; r];
                for j in 0..r { next_opp[j] = opp[j] * sig[base + j]; }
                let cfv = trav(ch_id, traverser, own, &next_opp, pos_d, neg_d, sw, pot_bb, r, fc0, fc1, eq_mat, apply_eqr, nodes, reg, cum);
                for i in 0..r { out[i] += cfv[i]; }
            }
            out
        }
    }

    let unit = vec![1.0; r];
    for t_idx in 1..=iters {
        let t = t_idx as f64;
        let pd = if t_idx == 1 { 1.0 } else { let tm1 = (t - 1.0).powf(1.5); tm1 / (tm1 + 1.0) };
        let nd = if t_idx == 1 { 1.0 } else { 0.5 };
        // Telescoped DCFR average-strategy weight (`t^2`), matching `ExactFlopSolver` & `flop.rs` (F5).
        let sw = t.powf(2.0);
        trav(0, 0, &unit, ip_prior, pd, nd, sw, pot_bb, r, fc0, fc1, &eq_mat, apply_realization, &nodes, &mut reg, &mut cum);
        trav(0, 1, &unit, oop_prior, pd, nd, sw, pot_bb, r, fc0, fc1, &eq_mat, apply_realization, &nodes, &mut reg, &mut cum);
    }

    let mut strat: Vec<Option<Vec<f64>>> = vec![None; n];
    for id in 0..n {
        if nodes[id].is_terminal { continue; }
        let na = nodes[id].action_next.len();
        let mut avg = vec![0.0; na * r];
        let unif = 1.0 / (na as f64);
        for i in 0..r {
            let mut s = 0.0;
            for a in 0..na { s += cum[id][a * r + i]; }
            for a in 0..na { avg[a * r + i] = if s <= 0.0 { unif } else { cum[id][a * r + i] / s }; }
        }
        strat[id] = Some(avg);
    }
    strat
}

#[allow(clippy::too_many_arguments)]
fn score_locked_flop_regret(
    board: [u8; 3],
    pot_bb: f64,
    eff_stack_bb: f64,
    fc0: &[u8],
    fc1: &[u8],
    oop_prior: &[f64],
    ip_prior: &[f64],
    abstraction: &str,
    eq_oop_ev: f64,
    eq_ip_ev: f64,
    candidate_strat: &[Option<Vec<f64>>],
    iters: u32,
    threads: usize,
) -> (f64, f64, f64) {
    // Lock OOP's flop strategy, solve opponent flop + all turn/river exactly
    let mut s_oop = ExactFlopSolver::new(
        board, pot_bb, eff_stack_bb, fc0.to_vec(), fc1.to_vec(), oop_prior.to_vec(), ip_prior.to_vec(), abstraction, threads,
    );
    for (id, nd) in s_oop.flop_nodes.iter().enumerate() {
        if !nd.is_terminal && nd.player == 0 {
            s_oop.locked_strat[id] = candidate_strat[id].clone();
        }
    }
    let (locked_oop_ev, _) = s_oop.run(iters);
    let oop_regret_pct = ((eq_oop_ev - locked_oop_ev) / pot_bb) * 100.0;

    // Lock IP's flop strategy, solve opponent flop + all turn/river exactly
    let mut s_ip = ExactFlopSolver::new(
        board, pot_bb, eff_stack_bb, fc0.to_vec(), fc1.to_vec(), oop_prior.to_vec(), ip_prior.to_vec(), abstraction, threads,
    );
    for (id, nd) in s_ip.flop_nodes.iter().enumerate() {
        if !nd.is_terminal && nd.player == 1 {
            s_ip.locked_strat[id] = candidate_strat[id].clone();
        }
    }
    let (_, locked_ip_ev) = s_ip.run(iters);
    let ip_regret_pct = ((eq_ip_ev - locked_ip_ev) / pot_bb) * 100.0;
    let mean_regret_pct = 0.5 * (oop_regret_pct + ip_regret_pct);
    (oop_regret_pct, ip_regret_pct, mean_regret_pct)
}

fn load_locked_strategy_file(path: &str, n_nodes: usize) -> Vec<Option<Vec<f64>>> {
    let txt = fs::read_to_string(path).expect("failed to read --lock-strategy file");
    let mut strat: Vec<Option<Vec<f64>>> = vec![None; n_nodes];
    for line in txt.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let node_id: usize = parts.next().unwrap().parse().expect("bad node_id");
        let vals: Vec<f64> = parts.map(|x| x.parse::<f64>().expect("bad float")).collect();
        strat[node_id] = Some(vals);
    }
    strat
}

fn compute_root_top_action_agreement_pct(
    exact_root: &[f64],
    neural_root: &[f64],
    na: usize,
    r: usize,
    oop_prior: &[f64],
) -> f64 {
    assert_eq!(exact_root.len(), na * r, "exact root strategy length mismatch");
    assert_eq!(neural_root.len(), na * r, "locked neural root strategy length mismatch");
    let mut total_w = 0.0f64;
    let mut agree_w = 0.0f64;
    for i in 0..r {
        let w = oop_prior[i];
        if w <= 0.0 {
            continue;
        }
        let mut best_ex = 0usize;
        let mut best_ex_p = exact_root[i];
        let mut best_nn = 0usize;
        let mut best_nn_p = neural_root[i];
        for a in 1..na {
            let pe = exact_root[a * r + i];
            if pe > best_ex_p {
                best_ex_p = pe;
                best_ex = a;
            }
            let pn = neural_root[a * r + i];
            if pn > best_nn_p {
                best_nn_p = pn;
                best_nn = a;
            }
        }
        total_w += w;
        if best_ex == best_nn {
            agree_w += w;
        }
    }
    if total_w > 0.0 {
        (agree_w / total_w) * 100.0
    } else {
        0.0
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut flop_idx: usize = 0;
    let mut iters: u32 = 150;
    let mut threads: usize = 14;
    let mut out_dir = String::from("data/golden_flops");
    let mut lock_strategy_path: Option<String> = None;
    let mut abstraction = String::from("golden_v1");
    let mut skip_baselines = false;
    let mut verdict_dump: Option<String> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--flop" => { i += 1; flop_idx = args[i].parse().expect("bad --flop"); }
            "--iters" => { i += 1; iters = args[i].parse().expect("bad --iters"); }
            "--threads" => { i += 1; threads = args[i].parse().expect("bad --threads"); }
            "--out-dir" => { i += 1; out_dir = args[i].clone(); }
            "--lock-strategy" => { i += 1; lock_strategy_path = Some(args[i].clone()); }
            "--abstraction" => { i += 1; abstraction = args[i].clone(); }
            // Ship-gate runs only need the neural score; the two baselines cost about 16 of 27 minutes per flop.
            "--skip-baselines" => { skip_baselines = true; }
            "--verdict-dump" => { i += 1; verdict_dump = Some(args[i].clone()); }
            other => { eprintln!("Unknown flag: {other}"); std::process::exit(1); }
        }
        i += 1;
    }
    // Validate abstraction early
    let _ = abstraction_params(&abstraction);

    let spec = &GOLDEN_FLOPS[flop_idx % GOLDEN_FLOPS.len()];
    let board = [parse_card(spec.board[0]), parse_card(spec.board[1]), parse_card(spec.board[2])];
    let (fc0, fc1, oop_p, ip_p) = build_compact_ranges(board);
    println!(
        "=== Golden Exact Flop #{flop_idx}: {} ({:?}) | pot={} eff={} | R={} | iters={} threads={} abstraction={} ===",
        spec.name, spec.board, spec.pot_bb, spec.eff_stack_bb, fc0.len(), iters, threads, abstraction
    );

    // 1. Unlocked Exact 3-Street Flop->Turn->River Solve
    let t0 = Instant::now();
    let mut exact = ExactFlopSolver::new(
        board, spec.pot_bb, spec.eff_stack_bb, fc0.clone(), fc1.clone(), oop_p.clone(), ip_p.clone(), &abstraction, threads,
    );
    let (eq_oop, eq_ip) = exact.run(iters);
    println!(
        "EXACT UNLOCKED ({:.1}s): OOP={eq_oop:.4}bb IP={eq_ip:.4}bb sum={:.4}bb",
        t0.elapsed().as_secs_f64(),
        eq_oop + eq_ip
    );

    if let Some(path) = &verdict_dump {
        let mut w = BufWriter::new(File::create(path).expect("create verdict dump"));
        writeln!(w, "pot {}", spec.pot_bb).unwrap();
        let reach = [oop_p.clone(), ip_p.clone()];
        exact.dump_action_values(0, &reach, &mut w);
        println!("wrote exact action values -> {path}");
        return;
    }

    let nan3 = (f64::NAN, f64::NAN, f64::NAN);
    // 2. Honest Baseline A: pure_equity (exact all-1,176-runout check-down equity)
    let (pe_oop_r, pe_ip_r, pe_mean_r) = if skip_baselines { nan3 } else {
        let pe_strat = solve_depth_limited_baseline(
            board, spec.pot_bb, spec.eff_stack_bb, &fc0, &fc1, &oop_p, &ip_p, &abstraction, false, 300,
        );
        score_locked_flop_regret(
            board, spec.pot_bb, spec.eff_stack_bb, &fc0, &fc1, &oop_p, &ip_p, &abstraction, eq_oop, eq_ip, &pe_strat, iters, threads,
        )
    };
    if skip_baselines { println!("BASELINES skipped (--skip-baselines)"); } else {
        println!("BASELINE pure_equity locked-flop regret: OOP={pe_oop_r:.3}% IP={pe_ip_r:.3}% MEAN={pe_mean_r:.3}% pot");
    }

    // 3. Honest Baseline B: equity_realization (IP 1.05x, OOP 0.90x)
    let (eqr_oop_r, eqr_ip_r, eqr_mean_r) = if skip_baselines { nan3 } else {
        let eqr_strat = solve_depth_limited_baseline(
            board, spec.pot_bb, spec.eff_stack_bb, &fc0, &fc1, &oop_p, &ip_p, &abstraction, true, 300,
        );
        score_locked_flop_regret(
            board, spec.pot_bb, spec.eff_stack_bb, &fc0, &fc1, &oop_p, &ip_p, &abstraction, eq_oop, eq_ip, &eqr_strat, iters, threads,
        )
    };
    if !skip_baselines {
        println!("BASELINE equity_realization locked-flop regret: OOP={eqr_oop_r:.3}% IP={eqr_ip_r:.3}% MEAN={eqr_mean_r:.3}% pot");
    }

    // 4. Optional Neural MLP Strategy Evaluation (--lock-strategy)
    let mut mlp_line = String::from("null");
    // `--lock-strategy` takes one path or several separated by commas (one exact solve scores all).
    let lock_paths: Vec<String> = lock_strategy_path.as_deref().map(|p| p.split(',').map(str::to_string).collect()).unwrap_or_default();
    for strat_path in &lock_paths {
        // `self` locks the exact solution's own strategy: what the score charges a perfect answer.
        let mlp_strat = if strat_path == "self" {
            (0..exact.flop_nodes.len())
                .map(|id| (!exact.flop_nodes[id].is_terminal).then(|| exact.avg_flop_strategy(id)))
                .collect()
        } else {
            load_locked_strategy_file(strat_path, exact.flop_nodes.len())
        };
        let (mlp_oop_r, mlp_ip_r, mlp_mean_r) = score_locked_flop_regret(
            board, spec.pot_bb, spec.eff_stack_bb, &fc0, &fc1, &oop_p, &ip_p, &abstraction, eq_oop, eq_ip, &mlp_strat, iters, threads,
        );
        let exact_root = exact.avg_flop_strategy(0);
        let na_root = exact.flop_nodes[0].action_next.len();
        let root_agree_pct = mlp_strat[0]
            .as_ref()
            .map(|nn_root| compute_root_top_action_agreement_pct(&exact_root, nn_root, na_root, fc0.len(), &oop_p))
            .unwrap_or(0.0);
        println!(
            "NEURAL MLP ({strat_path}) locked-flop regret: OOP={mlp_oop_r:.3}% IP={mlp_ip_r:.3}% MEAN={mlp_mean_r:.3}% pot | root_top_action_agree={root_agree_pct:.2}%"
        );
        let beats_both = mlp_mean_r < pe_mean_r && mlp_mean_r < eqr_mean_r;
        if skip_baselines {
            println!("GATE VERDICT (MLP < both baselines): not evaluated (--skip-baselines); use the MEAN regret above");
        } else {
            println!("GATE VERDICT (MLP < both baselines): {}", if beats_both { "PASS" } else { "FAIL" });
        }
        mlp_line = format!(
            "{{\"oop\": {:.4}, \"ip\": {:.4}, \"mean\": {:.4}, \"root_top_action_agree_pct\": {:.4}, \"beats_both_baselines\": {}}}",
            mlp_oop_r, mlp_ip_r, mlp_mean_r, root_agree_pct, beats_both
        );
    }

    fs::create_dir_all(&out_dir).unwrap();
    let out_file = Path::new(&out_dir).join(format!("golden_{}_{}.json", flop_idx, spec.name));
    let mut w = BufWriter::new(File::create(&out_file).unwrap());
    writeln!(
        w,
        "{{\n  \"flop\": \"{}\",\n  \"abstraction\": \"{}\",\n  \"board\": [\"{}\", \"{}\", \"{}\"],\n  \"pot_bb\": {},\n  \"eff_stack_bb\": {},\n  \"r_flop\": {},\n  \"iters\": {},\n  \"exact_oop_ev_bb\": {:.6},\n  \"exact_ip_ev_bb\": {:.6},\n  \"pure_equity_regret_pct_pot\": {{\"oop\": {:.4}, \"ip\": {:.4}, \"mean\": {:.4}}},\n  \"equity_realization_regret_pct_pot\": {{\"oop\": {:.4}, \"ip\": {:.4}, \"mean\": {:.4}}},\n  \"neural_mlp_regret_pct_pot\": {}\n}}",
        spec.name, abstraction, spec.board[0], spec.board[1], spec.board[2],
        spec.pot_bb, spec.eff_stack_bb, fc0.len(), iters,
        eq_oop, eq_ip, pe_oop_r, pe_ip_r, pe_mean_r, eqr_oop_r, eqr_ip_r, eqr_mean_r, mlp_line
    ).unwrap();
    println!("Saved golden reference -> {}", out_file.display());
}
