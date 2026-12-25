//! Native multi-threaded Rust solver IPC commands for Riverline Desktop.
//! Directly links `crates/riverline-solver` (`RiverSolverCore` & `TurnSolverCore`),
//! executes solves off the UI thread with `AtomicBool` cancellation, and caches the
//! active solved session for microsecond node inspection.

use crate::onnx_slot::{default_onnx_status, OnnxSlotStatus, TractTurnOracle};
use crate::solve_progress::{Estimator, ProgressSlot, SolveProgress};
use crate::request_guard::{
    fingerprint_flop, fingerprint_river, fingerprint_turn, validate_flop, validate_pushfold_request, validate_river,
    validate_river_three, validate_runouts_request, validate_turn,
};
use riverline_solver::flop::{FlopNeuralSolverCore, TrainedBox};
use riverline_solver::river::{RiverNodeFlat, RiverSolverCore};
use riverline_solver::river_multiway::{
    Average as RiverThreeAverage, RiverThreeSolver, Sizes as RiverThreeSizes, Spot as RiverThreeSpot,
    Start as RiverThreeStart,
};
use riverline_solver::runouts::compute_next_card_runouts;
use crate::kept_solves::{KeptNode, KeptNodes, KeptSolves, Street};
use riverline_solver::turn::{build_grouped_river_branches, TurnSolverCore, TurnStop};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{Emitter, State};

const SOLVER_LRU_CAPACITY: usize = 8;

struct CachedRiverEntry {
    /// Full request fingerprint (every field that influences the solve), compared byte for byte.
    fp: Vec<u8>,
    core: Arc<RiverSolverCore>,
    response: NativeRiverSolveResponse,
}

struct CachedTurnEntry {
    fp: Vec<u8>,
    core: Arc<TurnSolverCore>,
    response: NativeRiverSolveResponse,
}

/// The solve on screen: just solved, or read back from its file.
pub enum Shown<T> {
    Solved(Arc<T>),
    Kept(Arc<KeptNodes>),
}

impl<T> Clone for Shown<T> {
    fn clone(&self) -> Self {
        match self {
            Shown::Solved(core) => Shown::Solved(Arc::clone(core)),
            Shown::Kept(nodes) => Shown::Kept(Arc::clone(nodes)),
        }
    }
}

fn kept_node(nodes: &KeptNodes, node_id: usize) -> Result<&KeptNode, String> {
    nodes.get(node_id).ok_or_else(|| format!("Node {node_id} is out of range (0..{})", nodes.len()))
}

/// Writes a solve down on its own thread; the answer is already on screen. A solve that cannot be
/// written is only solved again next time.
fn keep_in_background<R, F>(kept: &KeptSolves, street: Street, fp: Vec<u8>, model: Option<String>, response: R, nodes: F)
where
    R: Serialize + Send + 'static,
    F: FnOnce() -> KeptNodes + Send + 'static,
{
    kept.begin(street, &fp);
    let kept = kept.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = kept.keep(street, &fp, model.as_deref(), &response, &nodes()) {
            eprintln!("{e}");
        }
    });
}

pub struct NativeSolverState {
    pub active_river: Mutex<Option<Shown<RiverSolverCore>>>,
    pub active_river_three: Mutex<Option<Arc<(RiverThreeSolver, RiverThreeAverage)>>>,
    pub active_turn: Mutex<Option<Shown<TurnSolverCore>>>,
    pub active_flop: Mutex<Option<Shown<FlopNeuralSolverCore>>>,
    pub active_oracle: Mutex<Option<Arc<TractTurnOracle>>>,
    river_lru: Mutex<VecDeque<CachedRiverEntry>>,
    turn_lru: Mutex<VecDeque<CachedTurnEntry>>,
    /// One flag per running solve; a cancel request sets all of them.
    cancel_flags: Mutex<Vec<Arc<AtomicBool>>>,
    progress: Arc<ProgressSlot>,
}

/// Registers a fresh cancel flag for one solve and removes it when dropped (also on early return),
/// clearing the progress shown once no solve is left.
pub struct SolveToken<'a> {
    state: &'a NativeSolverState,
    pub flag: Arc<AtomicBool>,
}

impl Drop for SolveToken<'_> {
    fn drop(&mut self) {
        if let Ok(mut flags) = self.state.cancel_flags.lock() {
            flags.retain(|f| !Arc::ptr_eq(f, &self.flag));
            if flags.is_empty() {
                self.state.progress.set(None);
            }
        }
    }
}

impl NativeSolverState {
    pub fn begin_solve(&self) -> SolveToken<'_> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut flags) = self.cancel_flags.lock() {
            flags.push(Arc::clone(&flag));
        }
        SolveToken { state: self, flag }
    }

    pub fn cancel_all(&self) {
        if let Ok(flags) = self.cancel_flags.lock() {
            for f in flags.iter() {
                f.store(true, Ordering::Relaxed);
            }
        }
    }
}

impl Default for NativeSolverState {
    fn default() -> Self {
        Self {
            active_river: Mutex::new(None),
            active_river_three: Mutex::new(None),
            active_turn: Mutex::new(None),
            active_flop: Mutex::new(None),
            active_oracle: Mutex::new(None),
            river_lru: Mutex::new(VecDeque::with_capacity(SOLVER_LRU_CAPACITY)),
            turn_lru: Mutex::new(VecDeque::with_capacity(SOLVER_LRU_CAPACITY)),
            cancel_flags: Mutex::new(Vec::new()),
            progress: Arc::default(),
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

fn default_one() -> f64 {
    1.0
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverSolveRequest {
    pub pot_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    #[serde(default = "default_one")]
    pub oop_bubble_factor: f64,
    #[serde(default = "default_one")]
    pub ip_bubble_factor: f64,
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTurnRunoutDto {
    pub card: u8,
    pub weight: f64,
    pub oop_ev_bb: f64,
    pub ip_ev_bb: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub river_runouts: Vec<NativeTurnRunoutDto>,
}

#[tauri::command]
pub fn get_native_capabilities(
    app: tauri::AppHandle,
    state: State<'_, NativeSolverState>,
) -> NativeCapabilities {
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let loaded = state
        .active_oracle
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|o| o.model_name().to_string()))
        .or_else(|| default_onnx_status().loaded_model_path);
    NativeCapabilities {
        native_solver: true,
        cpu_threads,
        loaded_onnx_model: loaded,
        app_version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
pub fn native_solve_progress(state: State<'_, NativeSolverState>) -> Option<SolveProgress> {
    state.progress.read()
}

#[tauri::command]
pub fn cancel_native_solve(state: State<'_, NativeSolverState>) {
    state.cancel_all();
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
    match guard.as_ref() {
        None => Ok(None),
        Some(Shown::Kept(nodes)) => kept_node(nodes, node_id).map(|n| Some(n.strategy.clone())),
        Some(Shown::Solved(core)) => {
            if node_id >= core.nodes.len() {
                return Err(format!(
                    "River node_id {node_id} is out of range (0..{})",
                    core.nodes.len()
                ));
            }
            Ok(Some(core.avg_strategy_for_node(node_id)))
        }
    }
}

#[tauri::command]
pub async fn solve_river_native(
    app: tauri::AppHandle,
    state: State<'_, NativeSolverState>,
    kept: State<'_, KeptSolves>,
    request: NativeRiverSolveRequest,
) -> Result<NativeRiverSolveResponse, String> {
    validate_river(&request)?;
    let fp = fingerprint_river(&request);
    if let Ok(mut lru) = state.river_lru.lock() {
        if let Some(pos) = lru.iter().position(|e| e.fp == fp) {
            let entry = lru.remove(pos).unwrap();
            let mut resp = entry.response.clone();
            resp.elapsed_ms = 0.2;
            let core_arc = Arc::clone(&entry.core);
            lru.push_front(entry);
            if let Ok(mut active) = state.active_river.lock() {
                *active = Some(Shown::Solved(core_arc));
            }
            kept.begin(Street::River, &fp);
            return Ok(resp);
        }
    }
    if let Some((mut resp, nodes)) = kept.find::<NativeRiverSolveResponse>(Street::River, &fp, None) {
        resp.elapsed_ms = 0.2;
        resp.root_avg_strategy.clone_from(&nodes[0].strategy);
        *state.active_river.lock().map_err(|_| "Native solver state lock poisoned".to_string())? = Some(Shown::Kept(Arc::new(nodes)));
        return Ok(resp);
    }

    let token = state.begin_solve();
    let cancel = Arc::clone(&token.flag);
    let app_for_events = app.clone();

    let (core, response) = tauri::async_runtime::spawn_blocking(move || {
        run_river_solve(request, &cancel, |payload| {
            let _ = app_for_events.emit("solver-progress", payload);
        })
    })
    .await
    .map_err(|e| format!("Native river solve thread failed: {e}"))?;

    let core_arc = Arc::new(core);
    if response.stop_reason != "cancelled" {
        let core = Arc::clone(&core_arc);
        let headline = NativeRiverSolveResponse { root_avg_strategy: Vec::new(), ..response.clone() };
        keep_in_background(&kept, Street::River, fp.clone(), None, headline, move || {
            core.nodes
                .iter()
                .enumerate()
                .map(|(i, n)| if n.is_terminal { KeptNode::default() } else { KeptNode { strategy: core.avg_strategy_for_node(i), values: None } })
                .collect()
        });
        if let Ok(mut lru) = state.river_lru.lock() {
            if lru.len() >= SOLVER_LRU_CAPACITY {
                lru.pop_back();
            }
            lru.push_front(CachedRiverEntry {
                fp,
                core: Arc::clone(&core_arc),
                response: response.clone(),
            });
        }
    }

    let mut guard = state
        .active_river
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    *guard = Some(Shown::Solved(core_arc));

    Ok(response)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeTurnRiverInput {
    pub card: u8,
    pub weight: f64,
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
    #[serde(default = "default_one")]
    pub oop_bubble_factor: f64,
    #[serde(default = "default_one")]
    pub ip_bubble_factor: f64,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub turn_card0: Vec<u8>,
    pub turn_card1: Vec<u8>,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub turn_nodes: Vec<NativeRiverNodeInput>,
    pub board: [u8; 4],
    /// The river cards to solve for and how likely each is.
    pub rivers: Vec<NativeTurnRiverInput>,
    pub river_templates: Vec<Option<NativeTurnRiverTemplateInput>>,
    #[serde(default)]
    pub locks: Vec<NativeRiverLockInput>,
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
    match guard.as_ref() {
        None => Ok(None),
        Some(Shown::Kept(nodes)) => kept_node(nodes, node_id).map(|n| Some(n.strategy.clone())),
        Some(Shown::Solved(core)) => {
            if node_id >= core.turn_nodes.len() {
                return Err(format!(
                    "Turn node_id {node_id} is out of range (0..{})",
                    core.turn_nodes.len()
                ));
            }
            Ok(Some(core.avg_turn_strategy_for_node(node_id)))
        }
    }
}

/// Value in bb of each action at a turn decision, action times hand; a hand with no value is null.
#[tauri::command]
pub async fn inspect_native_turn_node_evs(
    node_id: usize,
    state: State<'_, NativeSolverState>,
) -> Result<Option<Vec<f64>>, String> {
    let core = state
        .active_turn
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?
        .clone();
    let core = match core {
        None => return Ok(None),
        Some(Shown::Kept(nodes)) => return kept_node(&nodes, node_id).map(|n| n.values.clone()),
        Some(Shown::Solved(core)) => core,
    };
    tauri::async_runtime::spawn_blocking(move || Some(core.action_evs_for_node(node_id)))
        .await
        .map_err(|e| format!("Reading the turn solve failed: {e}"))
}

#[tauri::command]
pub async fn solve_turn_native(
    app: tauri::AppHandle,
    state: State<'_, NativeSolverState>,
    kept: State<'_, KeptSolves>,
    request: NativeTurnSolveRequest,
) -> Result<NativeRiverSolveResponse, String> {
    validate_turn(&request)?;
    let fp = fingerprint_turn(&request);
    if let Ok(mut lru) = state.turn_lru.lock() {
        if let Some(pos) = lru.iter().position(|e| e.fp == fp) {
            let entry = lru.remove(pos).unwrap();
            let mut resp = entry.response.clone();
            resp.elapsed_ms = 0.2;
            let core_arc = Arc::clone(&entry.core);
            lru.push_front(entry);
            if let Ok(mut active) = state.active_turn.lock() {
                *active = Some(Shown::Solved(core_arc));
            }
            kept.begin(Street::Turn, &fp);
            return Ok(resp);
        }
    }
    if let Some((mut resp, nodes)) = kept.find::<NativeRiverSolveResponse>(Street::Turn, &fp, None) {
        resp.elapsed_ms = 0.2;
        resp.root_avg_strategy.clone_from(&nodes[0].strategy);
        *state.active_turn.lock().map_err(|_| "Native solver state lock poisoned".to_string())? = Some(Shown::Kept(Arc::new(nodes)));
        return Ok(resp);
    }

    let token = state.begin_solve();
    let cancel = Arc::clone(&token.flag);
    let app_for_events = app.clone();
    let progress = Arc::clone(&state.progress);

    let (core, response) = tauri::async_runtime::spawn_blocking(move || {
        run_turn_solve(request, &cancel, &progress, |payload| {
            let _ = app_for_events.emit("solver-progress", payload);
        })
    })
    .await
    .map_err(|e| format!("Native turn solve thread failed: {e}"))?;

    let core_arc = Arc::new(core);
    if response.stop_reason != "cancelled" {
        let core = Arc::clone(&core_arc);
        let headline = NativeRiverSolveResponse { root_avg_strategy: Vec::new(), ..response.clone() };
        keep_in_background(&kept, Street::Turn, fp.clone(), None, headline, move || {
            core.turn_nodes
                .iter()
                .enumerate()
                .map(|(i, n)| if n.is_terminal { KeptNode::default() } else { KeptNode { strategy: core.avg_turn_strategy_for_node(i), values: Some(core.action_evs_for_node(i)) } })
                .collect()
        });
        if let Ok(mut lru) = state.turn_lru.lock() {
            if lru.len() >= SOLVER_LRU_CAPACITY {
                lru.pop_back();
            }
            lru.push_front(CachedTurnEntry {
                fp,
                core: Arc::clone(&core_arc),
                response: response.clone(),
            });
        }
    }

    let mut guard = state
        .active_turn
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    *guard = Some(Shown::Solved(core_arc));

    Ok(response)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRunoutRequest {
    pub hero: [u8; 2],
    pub villains: Vec<[u8; 2]>,
    pub board: Vec<u8>,
    pub dead: Vec<u8>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRunoutCardDto {
    pub card: u8,
    pub hero_equity_pct: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRunoutResponse {
    pub elapsed_ms: f64,
    pub cards: Vec<NativeRunoutCardDto>,
}

#[tauri::command]
pub async fn compute_runouts_native(
    request: NativeRunoutRequest,
) -> Result<NativeRunoutResponse, String> {
    validate_runouts_request(&request)?;
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let raw = compute_next_card_runouts(
            request.hero,
            &request.villains,
            &request.board,
            &request.dead,
        );
        let cards = raw
            .into_iter()
            .map(|r| NativeRunoutCardDto {
                card: r.card,
                hero_equity_pct: r.hero_equity_pct,
            })
            .collect();
        NativeRunoutResponse {
            elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
            cards,
        }
    })
    .await
    .map_err(|e| format!("Native runout thread failed: {e}"))
}

#[tauri::command]
pub async fn load_turn_model_native(
    path: String,
    hex_key: Option<String>,
    state: State<'_, NativeSolverState>,
) -> Result<OnnxSlotStatus, String> {
    let ext_ok = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("onnx") || e.eq_ignore_ascii_case("rlm"))
        .unwrap_or(false);
    if !ext_ok {
        return Err("Model files must be .onnx or .rlm.".to_string());
    }
    let path_clone = path.clone();
    let oracle = tauri::async_runtime::spawn_blocking(move || {
        TractTurnOracle::from_path(std::path::Path::new(&path_clone), hex_key.as_deref())
    })
    .await
    .map_err(|e| format!("Model loader thread failed: {e}"))??;

    let model_name = oracle.model_name().to_string();
    let mut status = default_onnx_status();
    status.loaded_model_path = Some(model_name);
    status.metadata = oracle.metadata().cloned();
    status.has_ood_output = oracle.has_ood_output();
    if let Ok(mut guard) = state.active_oracle.lock() {
        *guard = Some(Arc::new(oracle));
    }
    Ok(status)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFlopNeuralSolveRequest {
    pub board: [u8; 3],
    pub pot_bb: f64,
    pub eff_stack_bb: f64,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub card0: Vec<u8>,
    pub card1: Vec<u8>,
    pub oop_prior: Vec<f64>,
    pub ip_prior: Vec<f64>,
    pub nodes: Vec<NativeRiverNodeInput>,
    pub iterations: u32,
    /// Relative reach change below which a cached leaf value is reused. Omitted or 0 = exact.
    #[serde(default)]
    pub leaf_refresh_tolerance: Option<f64>,
    /// Bet abstraction of `nodes` (for example `golden_v1`). When the loaded model declares its
    /// own abstraction and this differs, the solve is refused.
    #[serde(default)]
    pub abstraction: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFlopNeuralSolveResponse {
    pub iterations: u32,
    pub cancelled: bool,
    pub elapsed_ms: f64,
    pub model_name: String,
    pub root_avg_strategy: Vec<f64>,
    pub oracle_calls: u64,
    pub oracle_rows: u64,
    pub cache_hits: u64,
    pub out_of_box_refreshes: u64,
    pub max_ood: f32,
    pub ood_rows_over_threshold: u64,
    /// `estimated`: model metadata present and no out-of-distribution signal.
    /// `out_of_distribution`: some leaf left the trained box or scored above the OOD threshold;
    ///   the caller should fall back to an exact solve.
    /// `uncharacterized`: the model carries no metadata, so nothing about its coverage is known.
    pub trust: String,
    /// Root expected values in bb (the pot is split between them), averaged over the last iterations.
    pub oop_ev_bb: Option<f64>,
    pub ip_ev_bb: Option<f64>,
    /// All-in equity (0 to 1) of the out-of-position range against the in-position range on this flop.
    pub oop_range_equity: f64,
}

#[tauri::command]
pub async fn solve_flop_neural_native(
    request: NativeFlopNeuralSolveRequest,
    state: State<'_, NativeSolverState>,
    kept: State<'_, KeptSolves>,
) -> Result<NativeFlopNeuralSolveResponse, String> {
    validate_flop(&request)?;
    let oracle = state
        .active_oracle
        .lock()
        .map_err(|_| "Oracle state lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "No Turn CFV neural model loaded. Load a .rlm or .onnx model first.".to_string())?;

    let metadata = oracle.metadata().cloned();
    if let Some(meta) = &metadata {
        if request.rake_pct > 0.0 || request.rake_cap_bb > 0.0 {
            if meta.rake_free {
                return Err("The loaded model was trained rake-free; a raked flop solve is unavailable.".to_string());
            }
            if request.rake_pct > meta.trained_rake_pct_max + 1e-9 {
                return Err(format!(
                    "Rake {:.1}% is above the model's trained maximum of {:.1}%.",
                    request.rake_pct * 100.0,
                    meta.trained_rake_pct_max * 100.0
                ));
            }
            if request.rake_pct > 0.0 && request.rake_cap_bb > meta.trained_rake_cap_bb_max + 1e-9 {
                return Err(format!(
                    "Rake cap {:.2} bb is above the model's trained maximum of {:.2} bb.",
                    request.rake_cap_bb,
                    meta.trained_rake_cap_bb_max
                ));
            }
        }
        // Require the flop tree's abstraction to be explicitly declared and match the model's
        // authenticated metadata so a mismatched bet tree is never silently scored.
        match request.abstraction.as_deref() {
            Some(requested) if requested == meta.abstraction => {}
            Some(requested) => {
                return Err(format!(
                    "Model was trained on abstraction '{}' but the flop tree uses '{requested}'.",
                    meta.abstraction
                ));
            }
            None => {
                return Err(format!(
                    "Model declares abstraction '{}' but the flop solve request omitted 'abstraction'.",
                    meta.abstraction
                ));
            }
        }
    }

    let fp = fingerprint_flop(&request);
    let model = oracle.model_name().to_string();
    if let Some((mut resp, nodes)) = kept.find::<NativeFlopNeuralSolveResponse>(Street::Flop, &fp, Some(&model)) {
        resp.elapsed_ms = 0.2;
        resp.root_avg_strategy.clone_from(&nodes[0].strategy);
        *state.active_flop.lock().map_err(|_| "Native flop solver lock poisoned".to_string())? = Some(Shown::Kept(Arc::new(nodes)));
        return Ok(resp);
    }

    let token = state.begin_solve();
    let cancel = Arc::clone(&token.flag);
    let progress = Arc::clone(&state.progress);

    let (core, resp) = tauri::async_runtime::spawn_blocking(move || -> Result<(FlopNeuralSolverCore, NativeFlopNeuralSolveResponse), String> {
        run_flop_solve(request, oracle, &cancel, &progress)
    })
    .await
    .map_err(|e| format!("Neural flop solver thread failed: {e}"))??;

    let core = Arc::new(core);
    if !resp.cancelled {
        let core = Arc::clone(&core);
        let headline = NativeFlopNeuralSolveResponse { root_avg_strategy: Vec::new(), ..resp.clone() };
        keep_in_background(&kept, Street::Flop, fp, Some(model), headline, move || {
            core.nodes
                .iter()
                .enumerate()
                .map(|(i, n)| if n.is_terminal { KeptNode::default() } else { KeptNode { strategy: core.avg_strategy_for_node(i), values: core.action_values_for_node(i).map(<[f64]>::to_vec) } })
                .collect()
        });
    }
    if let Ok(mut guard) = state.active_flop.lock() {
        *guard = Some(Shown::Solved(core));
    }
    Ok(resp)
}

#[tauri::command]
pub fn inspect_native_flop_node(
    node_id: usize,
    state: State<'_, NativeSolverState>,
) -> Result<Option<Vec<f64>>, String> {
    let guard = state
        .active_flop
        .lock()
        .map_err(|_| "Native flop solver lock poisoned".to_string())?;
    match guard.as_ref() {
        None => Ok(None),
        Some(Shown::Kept(nodes)) => kept_node(nodes, node_id).map(|n| Some(n.strategy.clone())),
        Some(Shown::Solved(core)) => {
            if node_id >= core.nodes.len() {
                return Err(format!(
                    "Flop node_id {node_id} is out of range (0..{})",
                    core.nodes.len()
                ));
            }
            Ok(Some(core.avg_strategy_for_node(node_id)))
        }
    }
}

/// Value in bb of each action at a flop decision, action times hand; a hand with no value is null.
#[tauri::command]
pub fn inspect_native_flop_node_evs(
    node_id: usize,
    state: State<'_, NativeSolverState>,
) -> Result<Option<Vec<f64>>, String> {
    let guard = state
        .active_flop
        .lock()
        .map_err(|_| "Native flop solver lock poisoned".to_string())?;
    match guard.as_ref() {
        None => Ok(None),
        Some(Shown::Kept(nodes)) => kept_node(nodes, node_id).map(|n| n.values.clone()),
        Some(Shown::Solved(core)) => Ok(core.action_values_for_node(node_id).map(<[f64]>::to_vec)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePushFoldRequest {
    pub stacks_bb: Vec<f64>,
    #[serde(default)]
    pub payouts: Vec<f64>,
    #[serde(default = "default_sb")]
    pub sb_bb: f64,
    #[serde(default = "default_bb")]
    pub bb_bb: f64,
    #[serde(default)]
    pub ante_bb: f64,
    #[serde(default)]
    pub bb_ante_bb: f64,
    #[serde(default = "default_max_callers")]
    pub max_callers: u8,
    #[serde(default = "default_pf_iters")]
    pub iters: u32,
}

fn default_sb() -> f64 {
    0.5
}
fn default_bb() -> f64 {
    1.0
}
fn default_max_callers() -> u8 {
    2
}
fn default_pf_iters() -> u32 {
    200
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePushFoldCallSpot {
    pub pusher: usize,
    pub caller: usize,
    pub call_freq: Vec<f64>,
    pub call_ev: Vec<f64>,
    pub call_pct: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePushFoldOvercall {
    pub pusher: usize,
    pub caller1: usize,
    pub caller2: usize,
    pub overcall_pct: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePushFoldResponse {
    pub num_players: usize,
    pub is_icm: bool,
    pub max_callers: u8,
    pub seat_labels: Vec<String>,
    pub hand_classes: Vec<String>,
    pub push_freq: Vec<Vec<f64>>,
    pub push_ev_diff: Vec<Vec<f64>>,
    pub push_pct: Vec<f64>,
    pub call_spots: Vec<NativePushFoldCallSpot>,
    pub overcall_summaries: Vec<NativePushFoldOvercall>,
    pub fold_equities: Vec<f64>,
    pub bubble_factors: Vec<Vec<f64>>,
    pub exploitability: f64,
    pub exploitability_unit: String,
    pub iterations: u32,
    pub elapsed_ms: f64,
    pub model_tier: String,
    pub assumptions: Vec<String>,
}

#[tauri::command]
pub async fn solve_pushfold_native(
    request: NativePushFoldRequest,
) -> Result<NativePushFoldResponse, String> {
    validate_pushfold_request(&request)?;
    let pf_req = riverline_solver::pushfold::PushFoldRequest {
        stacks_bb: request.stacks_bb,
        payouts: request.payouts,
        sb_bb: request.sb_bb,
        bb_bb: request.bb_bb,
        ante_bb: request.ante_bb,
        bb_ante_bb: request.bb_ante_bb,
        max_callers: request.max_callers,
        iters: request.iters,
    };

    let res = tauri::async_runtime::spawn_blocking(move || {
        riverline_solver::pushfold::solve_pushfold(&pf_req)
    })
    .await
    .map_err(|e| format!("Push/fold solver thread failed: {e}"))??;

    Ok(NativePushFoldResponse {
        num_players: res.num_players,
        is_icm: res.is_icm,
        max_callers: res.max_callers,
        seat_labels: res.seat_labels,
        hand_classes: riverline_solver::pushfold::HAND_CLASS_LABELS
            .iter()
            .map(|s| s.to_string())
            .collect(),
        push_freq: res.push_freq.into_iter().map(|a| a.to_vec()).collect(),
        push_ev_diff: res.push_ev_diff.into_iter().map(|a| a.to_vec()).collect(),
        push_pct: res.push_pct,
        call_spots: res
            .call_spots
            .into_iter()
            .map(|c| NativePushFoldCallSpot {
                pusher: c.pusher,
                caller: c.caller,
                call_freq: c.call_freq.to_vec(),
                call_ev: c.call_ev.to_vec(),
                call_pct: c.call_pct,
            })
            .collect(),
        overcall_summaries: res
            .overcall_summaries
            .into_iter()
            .map(|o| NativePushFoldOvercall {
                pusher: o.pusher,
                caller1: o.caller1,
                caller2: o.caller2,
                overcall_pct: o.overcall_pct,
            })
            .collect(),
        fold_equities: res.fold_equities,
        bubble_factors: res.bubble_factors,
        exploitability: res.exploitability,
        exploitability_unit: res.exploitability_unit,
        iterations: res.iterations,
        elapsed_ms: res.elapsed_ms,
        model_tier: res.model_tier,
        assumptions: res.assumptions,
    })
}

/// The river solve itself, without the window: the command above and the postflop sanity test both run it.
pub fn run_river_solve(
    request: NativeRiverSolveRequest,
    cancel: &AtomicBool,
    on_progress: impl Fn(NativeRiverProgressPayload),
) -> (RiverSolverCore, NativeRiverSolveResponse) {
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
        core.set_bubble_factors(request.oop_bubble_factor, request.ip_bubble_factor);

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

            on_progress(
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
            river_runouts: Vec::new(),
        };
        (core, response)
}

/// The turn solve itself, without the window.
pub fn run_turn_solve(
    request: NativeTurnSolveRequest,
    cancel: &AtomicBool,
    progress: &ProgressSlot,
    on_progress: impl Fn(NativeRiverProgressPayload),
) -> (TurnSolverCore, NativeRiverSolveResponse) {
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
        let rivers: Vec<(u8, f64)> = request.rivers.iter().map(|r| (r.card, r.weight)).collect();
        let branches = build_grouped_river_branches(
            request.board,
            &rivers,
            &request.turn_card0,
            &request.turn_card1,
            &request.oop_prior,
            &request.ip_prior,
        );
        let templates: Vec<Option<(f64, f64, Vec<RiverNodeFlat>)>> = request
            .river_templates
            .into_iter()
            .map(|opt| opt.map(|tpl| (tpl.pot_at_river, tpl.commit, map_nodes(tpl.nodes))))
            .collect();

        let pot_bb = request.pot_bb;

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
        core.set_bubble_factors(request.oop_bubble_factor, request.ip_bubble_factor);

        for lock in request.locks {
            core.set_node_lock(lock.node_id, lock.matrix_flat);
        }

        let max_iter = request.max_iterations.max(1);
        let pct_of_pot = |bb: f64| bb / pot_bb.max(1e-6) * 100.0;
        let mut estimate = Estimator::new(max_iter, request.target_exploitability_pct);
        progress.set(Some(SolveProgress::default()));

        let target_bb = request.target_exploitability_pct / 100.0 * pot_bb;
        let stop = core.solve_until(target_bb, max_iter, |passes, loss_bb| {
            let loss_pct = loss_bb.map(pct_of_pot);
            if let Some(pct) = loss_pct {
                estimate.record_check(passes, pct);
            }
            progress.set(Some(estimate.update(passes, t0.elapsed().as_secs_f64())));
            on_progress(
                NativeRiverProgressPayload {
                    iteration: passes,
                    max_iterations: max_iter,
                    elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
                    exploitability_pct_pot: loss_pct,
                },
            );
            !cancel.load(Ordering::Relaxed)
        });
        let stop_reason = match stop {
            TurnStop::Converged => "converged",
            TurnStop::MaxPasses => "max_iterations",
            TurnStop::Cancelled => "cancelled",
        }
        .to_string();

        // Range EVs weight each combo by its unblocked opponent mass (zero-sum with no rake).
        let report = core.compute_root_report();
        let root_avg_strategy = core.avg_turn_strategy_for_node(0);
        let root_oop_combo_evs = report.oop_combo_evs;
        let root_ip_combo_evs = report.ip_combo_evs;
        let expl_bb = report.exploitability_bb;
        let oop_ev_bb = report.oop_ev_bb;
        let ip_ev_bb = report.ip_ev_bb;
        let exploitability_pct_pot = pct_of_pot(expl_bb);

        let river_runouts = if stop == TurnStop::Cancelled {
            Vec::new()
        } else {
            core.river_runout_evs()
                .into_iter()
                .map(|(card, weight, oop_ev_bb, ip_ev_bb)| NativeTurnRunoutDto {
                    card,
                    weight,
                    oop_ev_bb,
                    ip_ev_bb,
                })
                .collect()
        };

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
            river_runouts,
        };
        (core, response)
}

/// The neural flop solve itself, without the window.
pub fn run_flop_solve(
    request: NativeFlopNeuralSolveRequest,
    oracle: Arc<TractTurnOracle>,
    cancel: &AtomicBool,
    progress: &ProgressSlot,
) -> Result<(FlopNeuralSolverCore, NativeFlopNeuralSolveResponse), String> {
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
        let mut solver = FlopNeuralSolverCore::new(
            request.board,
            request.pot_bb,
            request.eff_stack_bb,
            request.rake_pct,
            request.rake_cap_bb,
            request.card0,
            request.card1,
            request.oop_prior,
            request.ip_prior,
            nodes,
        );
        if let Some(t) = request.leaf_refresh_tolerance {
            solver.set_leaf_refresh_tolerance(t);
        }
        if let Some(meta) = oracle.metadata() {
            solver.set_trained_box(Some(TrainedBox {
                pot_min: meta.trained_pot_min,
                pot_max: meta.trained_pot_max,
                spr_min: meta.trained_spr_min,
                spr_max: meta.trained_spr_max,
            }));
            solver.set_ood_threshold(meta.ood_threshold);
            solver.set_rake_supported(!meta.rake_free);
        }
        let wanted = request.iterations.max(1);
        // In short runs so the screen can follow along; the passes are the same as one long run.
        let mut done = 0u32;
        progress.set(Some(SolveProgress::default()));
        while done < wanted && !cancel.load(Ordering::Relaxed) {
            let step = (wanted - done).min(2);
            done += solver.step_iterations_cancellable(step, oracle.as_ref(), &cancel)?;
            let fraction = done as f64 / wanted as f64;
            let elapsed = t0.elapsed().as_secs_f64();
            progress.set(Some(SolveProgress {
                fraction,
                seconds_left: (done >= 8).then(|| elapsed / done as f64 * (wanted - done) as f64),
            }));
        }
        // A given-up solve is thrown away, so only a finished one is worth pricing.
        if done >= wanted {
            solver.evaluate_average(oracle.as_ref())?;
        }
        let root_avg_strategy = solver.avg_strategy_for_node(0);
        let root_ev = solver.root_ev_bb();
        let oop_range_equity = solver.range_equity_oop();
        let st = solver.stats.clone();
        // Trigger `out_of_distribution` on OOD rate > 5% (threshold is val p99, so ~1% of normal
        // rows exceed it by design) rather than a single row firing on every multi-thousand-row solve.
        let ood_rate = if st.oracle_rows > 0 {
            (st.ood_rows_over_threshold as f64) / (st.oracle_rows as f64)
        } else {
            0.0
        };
        let trust = if oracle.metadata().is_none() {
            "uncharacterized"
        } else if st.out_of_box_refreshes > 0 || ood_rate > 0.05 {
            "out_of_distribution"
        } else {
            "estimated"
        };
        let resp = NativeFlopNeuralSolveResponse {
            iterations: solver.iteration(),
            cancelled: done < wanted,
            elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
            model_name: oracle.model_name().to_string(),
            root_avg_strategy,
            oracle_calls: st.oracle_calls,
            oracle_rows: st.oracle_rows,
            cache_hits: st.cache_hits,
            out_of_box_refreshes: st.out_of_box_refreshes,
            max_ood: st.max_ood,
            ood_rows_over_threshold: st.ood_rows_over_threshold,
            trust: trust.to_string(),
            oop_ev_bb: root_ev.map(|v| v.0),
            ip_ev_bb: root_ev.map(|v| v.1),
            oop_range_equity,
        };
        Ok((solver, resp))
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverThreeSolveRequest {
    pub board: [u8; 5],
    pub pot_bb: f64,
    pub stacks: [f64; 3],
    pub still_in: [bool; 3],
    /// Per-player range entries `(card0, card1, weight)`.
    pub ranges: [Vec<(u8, u8, f64)>; 3],
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    pub bets: Vec<f64>,
    pub raises: Vec<f64>,
    pub raise_cap: usize,
    pub all_in: bool,
    pub max_iterations: u32,
    pub target_gain_pct: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverThreeNodeInfo {
    pub id: usize,
    pub player: usize,
    pub invested: [f64; 3],
    pub folded: [bool; 3],
    pub kids: Vec<usize>,
    pub action_labels: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverThreeSolveResponse {
    pub stop_reason: String,
    pub passes: u32,
    pub elapsed_ms: f64,
    pub values_bb: [f64; 3],
    pub gains_bb: [f64; 3],
    pub worst_gain_pct_pot: f64,
    pub nodes: Vec<NativeRiverThreeNodeInfo>,
    pub hands_by_player: [Vec<(u8, u8)>; 3],
    pub root_strategy: Vec<f64>,
    pub root_reach_share: f64,
    pub root_action_freqs: Vec<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRiverThreeNodeStrategy {
    pub player: usize,
    pub reach_share: f64,
    pub action_freqs: Vec<f64>,
    pub strategy: Vec<f64>,
}

pub fn run_river_three_solve(
    request: NativeRiverThreeSolveRequest,
    cancel: &AtomicBool,
) -> Result<(RiverThreeSolver, RiverThreeAverage, NativeRiverThreeSolveResponse), String> {
    let t0 = Instant::now();
    let spot = RiverThreeSpot {
        board: request.board,
        pot: request.pot_bb,
        stacks: request.stacks,
        still_in: request.still_in,
        ranges: request.ranges,
        rake_pct: request.rake_pct,
        rake_cap: request.rake_cap_bb,
    };
    let sizes = RiverThreeSizes {
        bets: request.bets,
        raises: request.raises,
        raise_cap: request.raise_cap,
        all_in: request.all_in,
    };
    let mut solver = RiverThreeSolver::new(spot, &sizes, RiverThreeStart::Even)?;
    let max_passes = request.max_iterations.max(1);
    let stop = solver.solve_until(request.target_gain_pct, max_passes, |_passes, _gain| {
        !cancel.load(Ordering::Relaxed)
    });
    let stop_reason = match stop {
        TurnStop::Converged => "converged",
        TurnStop::MaxPasses => "max_iterations",
        TurnStop::Cancelled => "cancelled",
    }
    .to_string();

    let avg = solver.average();
    let measure = solver.table.measure(&avg);
    let nodes: Vec<NativeRiverThreeNodeInfo> = solver
        .table
        .nodes
        .iter()
        .enumerate()
        .map(|(id, n)| NativeRiverThreeNodeInfo {
            id,
            player: n.player,
            invested: n.invested,
            folded: n.folded,
            kids: n.kids.clone(),
            action_labels: (0..n.kids.len())
                .map(|a| n.action_label(&solver.table.nodes, a))
                .collect(),
        })
        .collect();
    let hands_by_player: [Vec<(u8, u8)>; 3] =
        std::array::from_fn(|p| solver.table.hands(p).to_vec());
    let root_strategy = if !solver.table.nodes.is_empty() && !solver.table.nodes[0].kids.is_empty() {
        avg.strategy(&solver.table, 0).to_vec()
    } else {
        Vec::new()
    };
    let (root_reach_share, root_action_freqs) =
        if !solver.table.nodes.is_empty() && !solver.table.nodes[0].kids.is_empty() {
            solver.table.node_play(&avg, 0)
        } else {
            (1.0, Vec::new())
        };

    let response = NativeRiverThreeSolveResponse {
        stop_reason,
        passes: solver.passes(),
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        values_bb: measure.value,
        gains_bb: measure.gain,
        worst_gain_pct_pot: measure.worst_gain_pct(),
        nodes,
        hands_by_player,
        root_strategy,
        root_reach_share,
        root_action_freqs,
    };
    Ok((solver, avg, response))
}

#[tauri::command]
pub async fn solve_river_three_native(
    state: State<'_, NativeSolverState>,
    request: NativeRiverThreeSolveRequest,
) -> Result<NativeRiverThreeSolveResponse, String> {
    validate_river_three(&request)?;
    let token = state.begin_solve();
    let cancel = Arc::clone(&token.flag);
    let (solver, avg, response) =
        tauri::async_runtime::spawn_blocking(move || run_river_three_solve(request, &cancel))
            .await
            .map_err(|e| format!("Native 3-player river solve thread failed: {e}"))??;
    let mut guard = state
        .active_river_three
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    *guard = Some(Arc::new((solver, avg)));
    Ok(response)
}

#[tauri::command]
pub fn inspect_native_river_three_node(
    node_id: usize,
    state: State<'_, NativeSolverState>,
) -> Result<Option<NativeRiverThreeNodeStrategy>, String> {
    let guard = state
        .active_river_three
        .lock()
        .map_err(|_| "Native solver state lock poisoned".to_string())?;
    let Some(active) = guard.as_ref() else {
        return Ok(None);
    };
    let (solver, avg) = active.as_ref();
    if node_id >= solver.table.nodes.len() {
        return Err(format!(
            "3-player river node_id {node_id} is out of range (0..{})",
            solver.table.nodes.len()
        ));
    }
    let node = &solver.table.nodes[node_id];
    if node.kids.is_empty() {
        return Ok(Some(NativeRiverThreeNodeStrategy {
            player: node.player,
            reach_share: 0.0,
            action_freqs: Vec::new(),
            strategy: Vec::new(),
        }));
    }
    let (reach_share, action_freqs) = solver.table.node_play(avg, node_id);
    Ok(Some(NativeRiverThreeNodeStrategy {
        player: node.player,
        reach_share,
        action_freqs,
        strategy: avg.strategy(&solver.table, node_id).to_vec(),
    }))
}
