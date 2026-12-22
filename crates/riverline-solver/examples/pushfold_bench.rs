//! Times the push/fold + ICM solver on typical configurations, and prints the reported
//! exploitability. Used for the release checks (`docs/plans/2026-12-21-wiring-slice.md`).
//!
//!   cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example pushfold_bench

use riverline_solver::pushfold::{solve_pushfold, PushFoldRequest};
use std::time::Instant;

struct Case {
    name: &'static str,
    stacks: Vec<f64>,
    payouts: Vec<f64>,
    max_callers: u8,
    iters: u32,
}

fn main() {
    let cases = vec![
        Case { name: "HU chip EV 10bb", stacks: vec![10.0, 10.0], payouts: vec![], max_callers: 1, iters: 1000 },
        Case { name: "HU chip EV 6bb", stacks: vec![6.0, 6.0], payouts: vec![], max_callers: 1, iters: 1000 },
        Case { name: "3-max chip EV 10bb", stacks: vec![10.0, 10.0, 10.0], payouts: vec![], max_callers: 2, iters: 180 },
        Case { name: "3-max ICM 10bb (50/30/20)", stacks: vec![10.0, 10.0, 10.0], payouts: vec![50.0, 30.0, 20.0], max_callers: 2, iters: 180 },
        Case { name: "6-max chip EV 12bb", stacks: vec![12.0; 6], payouts: vec![], max_callers: 2, iters: 180 },
        Case { name: "6-max ICM bubble (4 paid of 6? 40/30/20/10)", stacks: vec![14.0, 9.0, 12.0, 7.0, 10.0, 8.0], payouts: vec![40.0, 30.0, 20.0, 10.0], max_callers: 2, iters: 180 },
        Case { name: "9-max ICM 12bb (final table)", stacks: vec![12.0, 8.0, 15.0, 10.0, 6.0, 20.0, 9.0, 11.0, 14.0], payouts: vec![30.0, 20.0, 15.0, 10.0, 8.0, 6.0, 5.0, 4.0, 2.0], max_callers: 2, iters: 180 },
        Case { name: "satellite 6-max (3 equal seats)", stacks: vec![10.0, 10.0, 10.0, 10.0, 10.0, 10.0], payouts: vec![1.0, 1.0, 1.0], max_callers: 2, iters: 180 },
    ];
    for c in cases {
        let req = PushFoldRequest {
            stacks_bb: c.stacks.clone(),
            payouts: c.payouts.clone(),
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: c.max_callers,
            iters: c.iters,
        };
        let mut times = Vec::new();
        let mut last = None;
        for _ in 0..3 {
            let t0 = Instant::now();
            let r = solve_pushfold(&req);
            times.push(t0.elapsed().as_secs_f64() * 1000.0);
            last = Some(r);
        }
        times.sort_by(|a, b| a.partial_cmp(b).unwrap());
        match last.unwrap() {
            Ok(r) => println!(
                "{:<48} median {:>8.1} ms | iters {:>4} | expl {:.4} {} | icm={} | push% {:?}",
                c.name,
                times[1],
                r.iterations,
                r.exploitability,
                r.exploitability_unit,
                r.is_icm,
                r.push_pct.iter().map(|p| (p * 10.0).round() / 10.0).collect::<Vec<_>>()
            ),
            // call_pct per (pusher, caller) is printed below each case when it is short enough to read

            Err(e) => println!("{:<48} ERROR {e}", c.name),
        }
        if c.stacks.len() <= 3 {
            if let Ok(r) = solve_pushfold(&req) {
                for spot in &r.call_spots {
                    println!("    pusher {} vs caller {}: calls {:.1}%", spot.pusher, spot.caller, spot.call_pct);
                }
                println!("    seats {:?} bubble factors {:?}", r.seat_labels, r.bubble_factors);
            }
        }
    }
}
