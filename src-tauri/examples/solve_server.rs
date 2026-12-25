//! The desktop solver's commands without the window: one JSON request per line on stdin, one JSON
//! answer per line on stdout. The postflop sanity test (`src/domain/review/postflopSanity.test.ts`)
//! drives the app's own code against it, so thousands of spots go through the real solvers.
//!
//! Build: `cargo build --release --manifest-path src-tauri/Cargo.toml --example solve_server`
//! Run:   `solve_server <flop model .onnx>` with `ORT_DYLIB_PATH` set.

use riverline_desktop_lib::onnx_slot::TractTurnOracle;
use riverline_desktop_lib::solve_progress::ProgressSlot;
use riverline_desktop_lib::solver_commands::{run_flop_solve, run_river_solve, run_turn_solve};
use riverline_solver::flop::FlopNeuralSolverCore;
use riverline_solver::river::RiverSolverCore;
use riverline_solver::turn::TurnSolverCore;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

fn request<T: serde::de::DeserializeOwned>(args: &Value) -> Result<T, String> {
    serde_json::from_value(args["request"].clone()).map_err(|e| e.to_string())
}

fn main() {
    let model = std::env::args().nth(1).expect("usage: solve_server <model.onnx>");
    let oracle = Arc::new(TractTurnOracle::from_path(Path::new(&model), None).expect("load the flop model"));
    let cancel = AtomicBool::new(false);
    let progress = ProgressSlot::default();
    let mut river: Option<RiverSolverCore> = None;
    let mut turn: Option<TurnSolverCore> = None;
    let mut flop: Option<FlopNeuralSolverCore> = None;

    let stdout = std::io::stdout();
    for line in std::io::stdin().lock().lines() {
        let line = line.expect("read a request");
        let message: Value = serde_json::from_str(&line).expect("a JSON request");
        let args = &message["args"];
        let node = args["nodeId"].as_u64().unwrap_or(0) as usize;
        // A panic inside a solve is one spot's fault, not the end of the run.
        let answer = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<Value, String> {
            Ok(match message["command"].as_str().unwrap_or("") {
                "solve_river_native" => {
                    let (core, response) = run_river_solve(request(args)?, &cancel, |_| {});
                    river = Some(core);
                    json!(response)
                }
                "inspect_native_river_node" => json!(river.as_ref().map(|c| c.avg_strategy_for_node(node))),
                "solve_turn_native" => {
                    let (core, response) = run_turn_solve(request(args)?, &cancel, &progress, |_| {});
                    turn = Some(core);
                    json!(response)
                }
                "inspect_native_turn_node" => json!(turn.as_ref().map(|c| c.avg_turn_strategy_for_node(node))),
                "inspect_native_turn_node_evs" => json!(turn.as_ref().map(|c| c.action_evs_for_node(node))),
                "solve_flop_neural_native" => {
                    let (core, response) = run_flop_solve(request(args)?, oracle.clone(), &cancel, &progress)?;
                    flop = Some(core);
                    json!(response)
                }
                "inspect_native_flop_node" => json!(flop.as_ref().map(|c| c.avg_strategy_for_node(node))),
                "inspect_native_flop_node_evs" => {
                    json!(flop.as_ref().and_then(|c| c.action_values_for_node(node).map(<[f64]>::to_vec)))
                }
                "cancel_native_solve" => Value::Null,
                other => return Err(format!("unknown command {other}")),
            })
        }))
        .unwrap_or_else(|_| Err("the solver panicked".to_string()));
        let reply = match answer {
            Ok(value) => json!({ "ok": value }),
            Err(error) => json!({ "error": error }),
        };
        let mut out = stdout.lock();
        writeln!(out, "{reply}").and_then(|_| out.flush()).expect("write an answer");
    }
}
