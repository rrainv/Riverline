//! Closed-loop check of the preflop solver's equity-realization constants (design step 2.4).
//!
//! The preflop solver shares a pot that reaches a flop in proportion to `equity x realization`, with one
//! constant for the player in position and one for the player out of position. This example measures
//! what the flop solver actually gives: for each story (who opened, who called, single-raised or 3-bet
//! pot) it takes the ranges from the solved preflop ladder, solves a set of flops with the neural flop
//! solver, and reports the realization ratio `R_ip / R_oop` the flop play implies, which is the only
//! thing the preflop sharing rule depends on.
//!
//!   cargo run --release --manifest-path src-tauri/Cargo.toml --example realization_check -- \
//!     --model src-tauri/resources/models/C3_split_1024x3_int8.onnx --ladder engine/personal-strategy/data/preflop-ladder-v1.json \
//!     --flops 8 --iters 150

use riverline_desktop_lib::onnx_slot::TractTurnOracle;
use riverline_solver::flop::{FlopNeuralSolverCore, TrainedBox};
use riverline_solver::pushfold::HAND_CLASS_LABELS;
use riverline_solver::turn::{build_street_tree_min_spr, GOLDEN_V2_MIN_LEAF_SPR};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::time::Instant;

const FLOPS: [[&str; 3]; 16] = [
    ["As", "7d", "2c"], ["Js", "Ts", "7d"], ["Ks", "Kd", "4c"], ["Qh", "8h", "3h"],
    ["8s", "7d", "6c"], ["Ks", "Qs", "9c"], ["9h", "5h", "2c"], ["Ts", "Td", "3c"],
    ["Ad", "Kc", "5s"], ["Qc", "Jd", "9d"], ["6s", "5s", "4h"], ["Kh", "7h", "2s"],
    ["Ah", "Th", "8c"], ["Jc", "7c", "3d"], ["9s", "8d", "2h"], ["Qs", "Qd", "Ah"],
];

fn parse_card(s: &str) -> u8 {
    let b = s.as_bytes();
    let rank = match b[0] {
        b'2' => 0, b'3' => 1, b'4' => 2, b'5' => 3, b'6' => 4, b'7' => 5, b'8' => 6, b'9' => 7,
        b'T' => 8, b'J' => 9, b'Q' => 10, b'K' => 11, b'A' => 12, _ => panic!("bad rank {s}"),
    };
    let suit = match b[1] { b'c' => 0, b'd' => 1, b'h' => 2, b's' => 3, _ => panic!("bad suit {s}") };
    rank * 4 + suit
}

fn class_label(c0: u8, c1: u8) -> String {
    const R: &[u8; 13] = b"23456789TJQKA";
    let (r0, r1) = (c0 / 4, c1 / 4);
    let (hi, lo) = (r0.max(r1), r0.min(r1));
    let (h, l) = (R[hi as usize] as char, R[lo as usize] as char);
    if r0 == r1 { format!("{h}{l}") } else if c0 % 4 == c1 % 4 { format!("{h}{l}s") } else { format!("{h}{l}o") }
}

fn b64(s: &str) -> Vec<u8> {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut idx = [255u8; 256];
    for (i, c) in T.iter().enumerate() { idx[*c as usize] = i as u8; }
    let (mut out, mut acc, mut bits) = (Vec::new(), 0u32, 0u32);
    for ch in s.bytes().filter(|c| *c != b'=') {
        acc = (acc << 6) | idx[ch as usize] as u32;
        bits += 6;
        if bits >= 8 { bits -= 8; out.push(((acc >> bits) & 0xff) as u8); }
    }
    out
}

/// `[fold, call, raise]` per class for one named spot, plus the first raise size if any.
fn spot_mix(cfg: &Value, kind: &str, position: &str, raisers: &[&str]) -> Option<(Vec<[f64; 3]>, Option<f64>)> {
    let spots = cfg["spots"].as_array()?;
    let spot = spots.iter().find(|s| {
        s["kind"] == kind && s["position"] == position
            && s["raisers"].as_array().map(|r| r.iter().map(|x| x.as_str().unwrap_or("")).collect::<Vec<_>>() == raisers).unwrap_or(false)
    })?;
    let bytes = b64(spot["freq"].as_str()?);
    let actions: Vec<&str> = spot["actions"].as_array()?.iter().filter_map(|a| a.as_str()).collect();
    let mut out = vec![[0.0; 3]; 169];
    let mut raise_to = None;
    for (a, tok) in actions.iter().enumerate() {
        let slot = if *tok == "f" { 0 } else if *tok == "c" || *tok == "x" { 1 } else { 2 };
        if slot == 2 && raise_to.is_none() {
            raise_to = tok.strip_prefix('r').and_then(|v| v.parse::<f64>().ok());
        }
        for h in 0..169 { out[h][slot] += bytes[a * 169 + h] as f64 / 255.0; }
    }
    Some((out, raise_to))
}

struct Story {
    name: &'static str,
    /// Dead money in the pot besides the two players' investments.
    dead: f64,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut model, mut ladder, mut stack, mut table, mut format) =
        (String::new(), String::new(), 100.0f64, 6u64, String::from("cash_norake"));
    let (mut nflops, mut iters) = (8usize, 150u32);
    let mut only: Option<String> = None;
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--model" => { i += 1; model = args[i].clone(); }
            "--ladder" => { i += 1; ladder = args[i].clone(); }
            "--stack" => { i += 1; stack = args[i].parse().unwrap(); }
            "--table" => { i += 1; table = args[i].parse().unwrap(); }
            "--format" => { i += 1; format = args[i].clone(); }
            "--flops" => { i += 1; nflops = args[i].parse().unwrap(); }
            "--iters" => { i += 1; iters = args[i].parse().unwrap(); }
            "--story" => { i += 1; only = Some(args[i].clone()); }
            other => { eprintln!("unknown flag {other}"); std::process::exit(1); }
        }
        i += 1;
    }
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(&ladder).expect("read ladder")).expect("parse ladder");
    let cfg = doc["configs"].as_array().expect("configs").iter()
        .find(|c| c["tableSize"] == table && c["format"] == format.as_str() && c["stackBb"].as_f64() == Some(stack))
        .expect("no ladder tree for that table size, format and stack");
    let open_bb = cfg["openBb"].as_f64().unwrap();
    let oracle = TractTurnOracle::from_path(Path::new(&model), None).expect("load model");
    let label_index: HashMap<&str, usize> = HAND_CLASS_LABELS.iter().enumerate().map(|(i, l)| (*l, i)).collect();
    let abstraction_menu = (&[0.33, 0.75, 1.25][..], &[1.0][..], 1usize);

    // (story, oop mix, ip mix, pot, effective stack)
    let stories: Vec<(Story, Vec<[f64; 3]>, usize, Vec<[f64; 3]>, usize, f64, f64)> = {
        let mut v = Vec::new();
        let mut add = |name: &'static str, dead: f64, oop: Option<(Vec<[f64; 3]>, Option<f64>)>, oop_slot: usize,
                       ip: Option<(Vec<[f64; 3]>, Option<f64>)>, ip_slot: usize, invest: f64| {
            if let (Some((o, _)), Some((p, _))) = (oop, ip) {
                v.push((Story { name, dead }, o, oop_slot, p, ip_slot, 2.0 * invest + dead, stack - invest));
            }
        };
        // Single-raised pots: the opener raises (slot 2), the caller calls (slot 1).
        add("srp_btn_bb", 0.5, spot_mix(cfg, "facing_open", "BB", &["BTN"]), 1, spot_mix(cfg, "rfi", "BTN", &[]), 2, open_bb);
        add("srp_co_bb", 0.5, spot_mix(cfg, "facing_open", "BB", &["CO"]), 1, spot_mix(cfg, "rfi", "CO", &[]), 2, open_bb);
        add("srp_co_btn", 1.5, spot_mix(cfg, "rfi", "CO", &[]), 2, spot_mix(cfg, "facing_open", "BTN", &["CO"]), 1, open_bb);
        // 3-bet pot: BB 3-bets the button (OOP, raise slot), the button calls (IP, call slot).
        if let Some((_, Some(three))) = spot_mix(cfg, "facing_open", "BB", &["BTN"]) {
            add("3bp_btn_bb", 0.5, spot_mix(cfg, "facing_open", "BB", &["BTN"]), 2, spot_mix(cfg, "facing_3bet", "BTN", &["BTN", "BB"]), 1, three);
        }
        v
    };

    let mut summary: Vec<String> = Vec::new();
    for (story, oop_mix, oop_slot, ip_mix, ip_slot, pot, eff) in &stories {
        if only.as_deref().is_some_and(|o| o != story.name) { continue; }
        let t_story = Instant::now();
        let mut rhos = Vec::new();
        let mut shares = Vec::new();
        let mut eqs = Vec::new();
        for flop in FLOPS.iter().take(nflops) {
            let board = [parse_card(flop[0]), parse_card(flop[1]), parse_card(flop[2])];
            let mut c0s = Vec::new();
            let mut c1s = Vec::new();
            let (mut ow, mut iw) = (Vec::new(), Vec::new());
            for a in 0..52u8 {
                if board.contains(&a) { continue; }
                for b in (a + 1)..52u8 {
                    if board.contains(&b) { continue; }
                    let h = label_index[class_label(a, b).as_str()];
                    let (wo, wi) = (oop_mix[h][*oop_slot], ip_mix[h][*ip_slot]);
                    if wo <= 1e-9 && wi <= 1e-9 { continue; }
                    c0s.push(a); c1s.push(b); ow.push(wo); iw.push(wi);
                }
            }
            let (so, si): (f64, f64) = (ow.iter().sum(), iw.iter().sum());
            for w in &mut ow { *w /= so; }
            for w in &mut iw { *w /= si; }
            let r = c0s.len();
            let nodes = build_street_tree_min_spr(*pot, *eff, abstraction_menu.0, abstraction_menu.1, abstraction_menu.2, true, GOLDEN_V2_MIN_LEAF_SPR);
            let mut core = FlopNeuralSolverCore::new(board, *pot, *eff, 0.0, 0.0, c0s, c1s, ow, iw, nodes);
            if let Some(meta) = oracle.metadata() {
                core.set_trained_box(Some(TrainedBox { pot_min: meta.trained_pot_min, pot_max: meta.trained_pot_max, spr_min: meta.trained_spr_min, spr_max: meta.trained_spr_max }));
                core.set_ood_threshold(meta.ood_threshold);
                core.set_rake_supported(!meta.rake_free);
            }
            let t0 = Instant::now();
            core.step_iterations(iters, &oracle).expect("flop solve");
            let (ev_oop, ev_ip) = core.root_ev_bb().expect("root EV");
            let eq_oop = core.range_equity_oop();
            let share_oop = ev_oop / (ev_oop + ev_ip);
            // share_oop / (1 - share_oop) = (e * R_oop) / ((1 - e) * R_ip)  =>  R_ip / R_oop = (e / (1 - e)) * ((1 - s) / s)
            let rho = (eq_oop / (1.0 - eq_oop)) * ((1.0 - share_oop) / share_oop);
            println!(
                "  {} {} | R={} pot={:.1} eff={:.1} | eq_oop={:.3} share_oop={:.3} rho(ip/oop)={:.3} | {:.0}s",
                story.name, flop.join(""), r, pot, eff, eq_oop, share_oop, rho, t0.elapsed().as_secs_f64()
            );
            rhos.push(rho); shares.push(share_oop); eqs.push(eq_oop);
        }
        let n = rhos.len() as f64;
        let mean = rhos.iter().sum::<f64>() / n;
        let sd = (rhos.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / (n - 1.0).max(1.0)).sqrt();
        let line = format!(
            "{:<12} {} flops: mean eq_oop {:.3}, mean OOP share of pot {:.3}, R_ip/R_oop = {:.3} (sd {:.3}), {:.0} s",
            story.name, rhos.len(), eqs.iter().sum::<f64>() / n, shares.iter().sum::<f64>() / n, mean, sd, t_story.elapsed().as_secs_f64()
        );
        println!("{line}");
        summary.push(line);
    }
    println!("\nSummary ({table}-handed {format} {stack} bb, open {open_bb} bb, {iters} iterations):");
    for l in &summary { println!("  {l}"); }
    println!("Preflop solver constants for comparison: eqrIp/eqrOop = {}/{} (ratio {:.3})",
        cfg["eqrIp"], cfg["eqrOop"], cfg["eqrIp"].as_f64().unwrap() / cfg["eqrOop"].as_f64().unwrap());
}
