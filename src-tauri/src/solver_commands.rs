//! Native multi-threaded Rust solver IPC commands for Riverline Desktop.
//! Directly links `crates/riverline-solver` (`RiverSolverCore` & `TurnSolverCore`),
//! executes solves off the UI thread with `AtomicBool` cancellation, and caches the
//! active solved session for microsecond node inspection.

use crate::onnx_slot::default_onnx_status;
use riverline_solver::river::{RiverNodeFlat, RiverSolverCore};
use riverline_solver::turn::{RiverBranchSpec, TurnSolverCore};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{Emitter, State};

pub struct NativeSolverState {
    pub active_river: Mutex<Option<RiverSolverCore>>,
    pub active_turn: Mutex<Option<TurnSolverCore>>,
    pub cancel_flag: Arc<AtomicBool>,
}

impl Default for NativeSolverState {
    fn default() -> Self {
        Self {
            active_river: Mutex::new(None),
            active_turn: Mutex::new(None),
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCapabilities {
    pub native_solver: bool,
    pub cpu_threads: usize,
    pub loaded_onnx_model: Option<String>,
    pub app_version: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverNodeInput {
    pub is_terminal: bool,
    pub player: u8,
    pub terminal_reason: u8,
    pub invest0: f64,
    pub invest1: f64,
    pub action_next: Vec<usize>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverLockInput {
    pub node_id: usize,
    pub matrix_flat: Vec<f64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverSolveRequest {
    pub pot_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub card0: Vec<u8>,
    pub card1: Vec<u8>,
    pub scores: Vec<f64>,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub bucket_starts: Vec<usize>,
    pub bucket_ends: Vec<usize>,
    pub normalization_z: f64,
    pub nodes: Vec<NativeRiverNodeInput>,
    pub locks: Vec<NativeRiverLockInput>,
    pub max_iterations: u32,
    pub target_exploitability_pct: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverProgressPayload {
    pub iteration: u32,
    pub max_iterations: u32,
    pub elapsed_ms: f64,
    pub exploitability_pct_pot: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverSolveResponse {
    pub stop_reason: String,
    pub iteration: u32,
    pub elapsed_ms: f64,
    pub oop_ev_bb: f64,
    pub ip_ev_bb: f64,
    pub exploitability_pct_pot: f64,
    pub root_avg_strategy: Vec<f64>,
    pub root_oop_combo_evs: Vec<f64>,
    pub root_ip_combo_evs: Vec<f64>,
}

#[tauri::command]
pub fn get_native_capabilities() -> NativeCapabilities {
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let onnx = default_onnx_status();
    NativeCapabilities {
        native_solver: true,
        cpu_threads,
        loaded_onnx_model: onnx.loaded_model_path,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
pub fn cancel_native_solve(state: State<'_, NativeSolverState>) {
    state.cancel_flag.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn inspect_native_river_node(
    node_id: usize,
    state: State<'_, NativeSolverState>,
) -> Result<Option<Vec<f64>>, String> {
    let guard = state
        .active_river
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    Ok(guard
        .as_ref()
        .map(|core| core.avg_strategy_for_node(node_id)))
}

#[tauri::command]
pub async fn solve_river_native(
    app: tauri::AppHandle,
    state: State<'_, NativeSolverState>,
    request: NativeRiverSolveRequest,
) -> Result<NativeRiverSolveResponse, String> {
    state.cancel_flag.store(false, Ordering::Relaxed);
    let cancel = Arc::clone(&state.cancel_flag);
    let app_for_events = app.clone();

    let (core, response) = tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let nodes: Vec<RiverNodeFlat> = request
            .nodes
            .into_iter()
            .map(|n| RiverNodeFlat {
                is_terminal: n.is_terminal,
                player: n.player,
                terminal_reason: n.terminal_reason,
                invest0: n.invest0,
                invest1: n.invest1,
                action_next: n.action_next,
            })
            .collect();

        let mut core = RiverSolverCore::new(
            request.pot_bb,
            request.rake_pct,
            request.rake_cap_bb,
            request.alpha,
            request.beta,
            request.gamma,
            request.card0,
            request.card1,
            request.scores,
            request.oop_prior,
            request.ip_prior,
            request.bucket_starts,
            request.bucket_ends,
            request.normalization_z,
            nodes,
        );

        for lock in request.locks {
            core.set_node_lock(lock.node_id, lock.matrix_flat);
        }

        let max_iter = request.max_iterations.max(1);
        let chunk = 25u32;
        let mut stop_reason = "max_iterations".to_string();
        let mut last_br = None;

        while core.iteration() < max_iter {
            if cancel.load(Ordering::Relaxed) {
                stop_reason = "cancelled".to_string();
                break;
            }
            let step = (max_iter - core.iteration()).min(chunk);
            core.step_iterations(step);

            let iter_now = core.iteration();
            let check_br = iter_now == max_iter || iter_now % 50 == 0;
            let expl = if check_br {
                let br = core.compute_best_response();
                let pct = br.exploitability_pct_pot;
                last_br = Some(br);
                Some(pct)
            } else {
                None
            };

            let _ = app_for_events.emit(
                "solver-progress",
                NativeRiverProgressPayload {
                    iteration: iter_now,
                    max_iterations: max_iter,
                    elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
                    exploitability_pct_pot: expl,
                },
            );

            if let Some(pct) = expl {
                if pct <= request.target_exploitability_pct {
                    stop_reason = "converged".to_string();
                    break;
                }
            }
        }

        let br = last_br.unwrap_or_else(|| core.compute_best_response());
        let root_avg_strategy = core.avg_strategy_for_node(0);
        let (root_oop_combo_evs, root_ip_combo_evs) = core.compute_root_combo_evs();
        let response = NativeRiverSolveResponse {
            stop_reason,
            iteration: core.iteration(),
            elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
            oop_ev_bb: br.oop_ev_bb,
            ip_ev_bb: br.ip_ev_bb,
            exploitability_pct_pot: br.exploitability_pct_pot,
            root_avg_strategy,
            root_oop_combo_evs,
            root_ip_combo_evs,
        };
        (core, response)
    })
    .await
    .map_err(|e| format!("Native river solve thread failed: {e}"))?;

    let mut guard = state
        .active_river
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    *guard = Some(core);

    Ok(response)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTurnBranchInput {
    pub weight: f64,
    pub card0: Vec<u8>,
    pub card1: Vec<u8>,
    pub river_to_turn_idx: Vec<usize>,
    pub bucket_starts: Vec<usize>,
    pub bucket_ends: Vec<usize>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTurnRiverTemplateInput {
    pub pot_at_river: f64,
    pub commit: f64,
    pub nodes: Vec<NativeRiverNodeInput>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTurnSolveRequest {
    pub pot_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub turn_card0: Vec<u8>,
    pub turn_card1: Vec<u8>,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub turn_nodes: Vec<NativeRiverNodeInput>,
    pub branches: Vec<NativeTurnBranchInput>,
    pub river_templates: Vec<Option<NativeTurnRiverTemplateInput>>,
    pub max_iterations: u32,
    pub target_exploitability_pct: f64,
}

#[tauri::command]
pub fn inspect_native_turn_node(
    node_id: usize,
    state: State<'_, NativeSolverState>,
) -> Result<Option<Vec<f64>>, String> {
    let guard = state
        .active_turn
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    Ok(guard
        .as_ref()
        .map(|core| core.avg_turn_strategy_for_node(node_id)))
}

#[tauri::command]
pub async fn solve_turn_native(
    app: tauri::AppHandle,
    state: State<'_, NativeSolverState>,
    request: NativeTurnSolveRequest,
) -> Result<NativeRiverSolveResponse, String> {
    state.cancel_flag.store(false, Ordering::Relaxed);
    let cancel = Arc::clone(&state.cancel_flag);
    let app_for_events = app.clone();

    let (core, response) = tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let map_nodes = |input: Vec<NativeRiverNodeInput>| -> Vec<RiverNodeFlat> {
            input
                .into_iter()
                .map(|n| RiverNodeFlat {
                    is_terminal: n.is_terminal,
                    player: n.player,
                    terminal_reason: n.terminal_reason,
                    invest0: n.invest0,
                    invest1: n.invest1,
                    action_next: n.action_next,
                })
                .collect()
        };

        let turn_nodes = map_nodes(request.turn_nodes);
        let branches: Vec<RiverBranchSpec> = request
            .branches
            .into_iter()
            .map(|b| RiverBranchSpec {
                weight: b.weight,
                card0: b.card0,
                card1: b.card1,
                river_to_turn_idx: b.river_to_turn_idx,
                bucket_starts: b.bucket_starts,
                bucket_ends: b.bucket_ends,
            })
            .collect();
        let templates: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = request
            .river_templates
            .into_iter()
            .map(|opt| opt.map(|tpl| (tpl.pot_at_river, tpl.commit, map_nodes(tpl.nodes))))
            .collect();

        let pot_bb = request.pot_bb;
        let oop_prior_copy = request.oop_prior.clone();
        let ip_prior_copy = request.ip_prior.clone();

        let mut core = TurnSolverCore::new(
            pot_bb,
            request.rake_pct,
            request.rake_cap_bb,
            request.alpha,
            request.beta,
            request.gamma,
            request.turn_card0,
            request.turn_card1,
            request.oop_prior,
            request.ip_prior,
            turn_nodes,
            branches,
            templates,
        );

        let max_iter = request.max_iterations.max(1);
        let chunk = 10u32;
        let mut stop_reason = "max_iterations".to_string();

        while core.iteration() < max_iter {
            if cancel.load(Ordering::Relaxed) {
                stop_reason = "cancelled".to_string();
                break;
            }
            let step = (max_iter - core.iteration()).min(chunk);
            core.step_iterations(step);

            let iter_now = core.iteration();
            let check_br = iter_now == max_iter || iter_now % 25 == 0;
            let expl_pct = if check_br {
                let (_, _, expl_bb) = core.compute_best_response();
                Some((expl_bb / pot_bb.max(1e-6)) * 100.0)
            } else {
                None
            };

            let _ = app_for_events.emit(
                "solver-progress",
                NativeRiverProgressPayload {
                    iteration: iter_now,
                    max_iterations: max_iter,
                    elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
                    exploitability_pct_pot: expl_pct,
                },
            );

            if let Some(pct) = expl_pct {
                if pct <= request.target_exploitability_pct {
                    stop_reason = "converged".to_string();
                    break;
                }
            }
        }

        let (root_oop_combo_evs, root_ip_combo_evs, expl_bb) =
            core.compute_root_evs_and_exploitability();
        let root_avg_strategy = core.avg_turn_strategy_for_node(0);

        let mut oop_w = 0.0f64;
        let mut oop_ev_sum = 0.0f64;
        let mut ip_w = 0.0f64;
        let mut ip_ev_sum = 0.0f64;
        for i in 0..oop_prior_copy.len() {
            let ow = oop_prior_copy[i];
            if ow > 0.0 {
                oop_w += ow;
                oop_ev_sum += ow * root_oop_combo_evs[i];
            }
            let iw = ip_prior_copy[i];
            if iw > 0.0 {
                ip_w += iw;
                ip_ev_sum += iw * root_ip_combo_evs[i];
            }
        }
        let oop_ev_bb = if oop_w > 1e-12 { oop_ev_sum / oop_w } else { 0.0 };
        let ip_ev_bb = if ip_w > 1e-12 { ip_ev_sum / ip_w } else { 0.0 };
        let exploitability_pct_pot = (expl_bb / pot_bb.max(1e-6)) * 100.0;

        let response = NativeRiverSolveResponse {
            stop_reason,
            iteration: core.iteration(),
            elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
            oop_ev_bb,
            ip_ev_bb,
            exploitability_pct_pot,
            root_avg_strategy,
            root_oop_combo_evs,
            root_ip_combo_evs,
        };
        (core, response)
    })
    .await
    .map_err(|e| format!("Native turn solve thread failed: {e}"))?;

    let mut guard = state
        .active_turn
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    *guard = Some(core);

    Ok(response)
}
