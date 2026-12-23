//! Writes down what flop solves really ask the turn network, so those spots can be solved exactly.
//!
//! Training on made-up ranges leaves the network weakest where the solver leans on it: ranges already
//! split by a flop bet or a check. This example runs many flop solves (random flops, stacks and range
//! pairs) and keeps a random sample of the questions. `datagen --spots-file` then solves them.
//!
//! One record is 2,664 bytes: turn board (4 card codes), pot and stack (f32), then both ranges, one byte
//! per hand (`255 * cube root of weight / heaviest weight`), out of position first.
//!
//!   cargo run --release --manifest-path src-tauri/Cargo.toml --example leaf_questions -- \
//!     --model src-tauri/resources/models/C4_split_1024x3_int8.onnx --flops 2500 --out questions.bin

use riverline_desktop_lib::onnx_slot::TractTurnOracle;
use riverline_solver::flop::{FlopNeuralSolverCore, OracleOutput, TurnCfvLeafOracle};
use riverline_solver::pot_share::PotShare;
use riverline_solver::preflop::{solve_preflop, PreflopConfig};
use riverline_solver::pushfold::{preflop_eq_table, HAND_CLASS_LABELS};
use riverline_solver::turn::{build_street_tree_min_spr, GOLDEN_V2_MIN_LEAF_SPR};
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

const HANDS: usize = 1326;

/// Ranks of the flops the network is judged on (`GOLDEN_FLOPS`); no question may come from them.
const TEST_FLOPS: &str = "A72 JT7 KK4 Q83 876 KQ9 952 TT3 AK5 J73 654 AA9 442 888 K72 QJ9";

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn normal(&mut self) -> f64 {
        (-2.0 * self.unit().max(1e-12).ln()).sqrt() * (std::f64::consts::TAU * self.unit()).cos()
    }
    /// Even on a logarithmic scale.
    fn between(&mut self, lo: f64, hi: f64) -> f64 {
        lo * (hi / lo).powf(self.unit())
    }
}

/// Keeps an even sample of the rows that pass through.
struct Sample {
    rng: Rng,
    seen: usize,
    keep: usize,
    rows: Vec<Vec<f32>>,
}

struct Listener<'a> {
    inner: &'a TractTurnOracle,
    sample: Mutex<Sample>,
}

impl Listener<'_> {
    fn hear(&self, features: &[f32], rows: usize) {
        let width = features.len() / rows;
        let mut s = self.sample.lock().unwrap();
        for row in features.chunks_exact(width) {
            s.seen += 1;
            if s.rows.len() < s.keep {
                s.rows.push(row.to_vec());
            } else {
                let seen = s.seen;
                let k = s.rng.below(seen);
                if k < s.keep {
                    s.rows[k] = row.to_vec();
                }
            }
        }
    }
}

impl TurnCfvLeafOracle for Listener<'_> {
    fn eval_turn_batch(&self, features: &[f32], rows: usize) -> Result<Vec<f32>, String> {
        self.hear(features, rows);
        self.inner.eval_turn_batch(features, rows)
    }
    fn eval_turn_batch_scored(&self, features: &[f32], rows: usize) -> Result<OracleOutput, String> {
        self.hear(features, rows);
        self.inner.eval_turn_batch_scored(features, rows)
    }
    fn eval_turn_batches_scored(&self, batches: &[Vec<f32>], rows: usize) -> Result<Vec<OracleOutput>, String> {
        batches.iter().for_each(|b| self.hear(b, rows));
        self.inner.eval_turn_batches_scored(batches, rows)
    }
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

/// Out of position first: ranges by hand class, pot and stack behind.
type Pot = ([Vec<f64>; 2], f64, f64);

/// Every two-player pot of a few common lines of a solved six-handed tree.
fn solved_pots(stack: f64) -> Vec<Pot> {
    let cfg = PreflopConfig { share: Some(PotShare::measured()), three_way: true, iterations: 60, stack_bb: stack, ..PreflopConfig::default() };
    let sol = solve_preflop(&cfg).expect("preflop solve");
    let taken = |history: &str, action: usize| sol.mix_at(history).filter(|m| m.freq.len() > action).map(|m| m.freq[action].to_vec());
    let both = |a: Vec<f64>, b: Vec<f64>| -> Vec<f64> { a.iter().zip(&b).map(|(x, y)| x * y).collect() };
    let mut out = Vec::new();
    for (open, behind) in [("", 4), ("f", 3), ("f-f", 2), ("f-f-f", 1)] {
        let join = |s: &str| if open.is_empty() { s.to_string() } else { format!("{open}-{s}") };
        let folds = "-f".repeat(behind);
        let Some(opener) = taken(open, 1) else { continue };
        if let Some(bb) = taken(&join(&format!("r2.5{folds}")), 1) {
            out.push(([bb, opener.clone()], 5.5, stack - 2.5));
        }
        if let (Some(bb), Some(call)) = (taken(&join(&format!("r2.5{folds}")), 2), taken(&join(&format!("r2.5{folds}-r10")), 1)) {
            out.push(([bb, both(opener, call)], 20.5, stack - 10.0));
        }
    }
    out.retain(|p| p.2 > 1.0 && p.0.iter().all(|r| r.iter().sum::<f64>() > 1.0));
    out
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut model, mut out) = (String::new(), String::from("questions.bin"));
    let (mut flops, mut iters, mut per_flop, mut seed) = (100usize, 60u32, 40usize, 1u64);
    let mut i = 1;
    while i < args.len() {
        let flag = args[i].clone();
        let mut next = || { i += 1; args[i].clone() };
        match flag.as_str() {
            "--model" => model = next(),
            "--out" => out = next(),
            "--flops" => flops = next().parse().unwrap(),
            "--iters" => iters = next().parse().unwrap(),
            "--per-flop" => per_flop = next().parse().unwrap(),
            "--seed" => seed = next().parse().unwrap(),
            other => { eprintln!("unknown flag {other}"); std::process::exit(1); }
        }
        i += 1;
    }
    let oracle = TractTurnOracle::from_path(Path::new(&model), None).expect("load model");
    let pots: Vec<Pot> = [25.0, 50.0, 100.0].into_iter().flat_map(solved_pots).collect();
    eprintln!("{} solved preflop pots", pots.len());
    // Hands by raw equity against everything, for made-up "top so many percent" ranges.
    let table = preflop_eq_table();
    let combos: Vec<f64> = HAND_CLASS_LABELS.iter().map(|l| if l.len() == 2 { 6.0 } else if l.ends_with('s') { 4.0 } else { 12.0 }).collect();
    let mut order: Vec<usize> = (0..169).collect();
    let average: Vec<f64> = (0..169).map(|a| (0..169).map(|b| combos[b] * table.eq[a * 169 + b]).sum::<f64>()).collect();
    order.sort_by(|&a, &b| average[b].total_cmp(&average[a]));

    let mut rng = Rng(seed.wrapping_mul(0x5851_f42d_4c95_7f2d));
    let mut file = std::io::BufWriter::new(std::fs::File::create(&out).expect("create"));
    let (t0, mut written, mut done) = (Instant::now(), 0usize, 0usize);
    while done < flops {
        // One flop in ten is made paired on top of the one in six that comes naturally.
        let mut board = [rng.below(52) as u8, rng.below(52) as u8, rng.below(52) as u8];
        if board[0] == board[1] || board[0] == board[2] || board[1] == board[2] { continue; }
        if rng.unit() < 0.1 {
            board[1] = board[0] / 4 * 4 + (board[0] % 4 + 1 + rng.below(3) as u8) % 4;
            if board[2] == board[1] { continue; }
        }
        let mut ranks: Vec<u8> = board.iter().map(|c| b"23456789TJQKA"[(c / 4) as usize]).collect();
        ranks.sort_by_key(|r| std::cmp::Reverse(b"23456789TJQKA".iter().position(|x| x == r)));
        if TEST_FLOPS.split(' ').any(|t| t.as_bytes() == ranks) { continue; }

        let (mut by_class, mut pot, mut stack) = if rng.unit() < 0.6 {
            pots[rng.below(pots.len())].clone()
        } else {
            let mut made = || -> Vec<f64> {
                let share = rng.between(0.06, 0.75) * 1326.0;
                let capped = if rng.unit() < 0.4 { rng.unit() * 0.06 * 1326.0 } else { 0.0 };
                let mut sum = 0.0;
                let mut w = vec![0.0; 169];
                for &h in &order {
                    sum += combos[h];
                    if sum > capped { w[h] = 1.0; }
                    if sum > share + capped { break; }
                }
                w
            };
            ([made(), made()], 0.0, 0.0)
        };
        // Real players do not hold exactly the solved range.
        let blur = rng.unit() * 0.8;
        for w in &mut by_class { w.iter_mut().for_each(|v| *v *= (blur * rng.normal()).exp()); }
        if pot == 0.0 || rng.unit() < 0.4 {
            pot = rng.between(3.0, 60.0);
            stack = pot * rng.between(0.4, 20.0);
        }
        let (mut c0, mut c1, mut w) = (Vec::new(), Vec::new(), [Vec::new(), Vec::new()]);
        for a in 0..52u8 {
            for b in a + 1..52u8 {
                if board.contains(&a) || board.contains(&b) { continue; }
                let h = class_index(a, b);
                if by_class[0][h] + by_class[1][h] <= 1e-6 { continue; }
                c0.push(a);
                c1.push(b);
                w[0].push(by_class[0][h]);
                w[1].push(by_class[1][h]);
            }
        }
        if w.iter().any(|r| r.iter().sum::<f64>() < 1e-3) { continue; }
        for r in &mut w { let s: f64 = r.iter().sum(); r.iter_mut().for_each(|v| *v /= s); }
        let nodes = build_street_tree_min_spr(pot, stack, &[0.33, 0.75, 1.25], &[1.0], 1, true, GOLDEN_V2_MIN_LEAF_SPR);
        let mut core = FlopNeuralSolverCore::new(board, pot, stack, 0.0, 0.0, c0, c1, w[0].clone(), w[1].clone(), nodes);
        let listener = Listener { inner: &oracle, sample: Mutex::new(Sample { rng: Rng(rng.next()), seen: 0, keep: per_flop, rows: Vec::new() }) };
        if let Err(e) = core.step_iterations(iters, &listener) {
            eprintln!("skipped a flop: {e}");
            continue;
        }
        for row in listener.sample.into_inner().unwrap().rows {
            let scal = &row[2 * HANDS + 52..];
            let (spr, pot) = (scal[0].exp() - 1.0, (scal[2] * 5.0).exp() - 1.0);
            let cards: Vec<u8> = (0..52u8).filter(|&c| row[2 * HANDS + c as usize] > 0.5).collect();
            assert_eq!(cards.len(), 4, "a question has four board cards");
            file.write_all(&cards).unwrap();
            file.write_all(&pot.to_le_bytes()).unwrap();
            file.write_all(&(pot * spr).to_le_bytes()).unwrap();
            for r in [&row[..HANDS], &row[HANDS..2 * HANDS]] {
                let top = r.iter().fold(1e-30f32, |m, &v| m.max(v));
                let bytes: Vec<u8> = r.iter().map(|v| ((v.max(0.0) / top).cbrt() * 255.0).round() as u8).collect();
                file.write_all(&bytes).unwrap();
            }
            written += 1;
        }
        done += 1;
        if done % 50 == 0 {
            file.flush().unwrap();
            eprintln!("{done} flops, {written} questions, {:.0} s", t0.elapsed().as_secs_f64());
        }
    }
    file.flush().unwrap();
    eprintln!("{written} questions from {done} flops in {:.0} s", t0.elapsed().as_secs_f64());
}
