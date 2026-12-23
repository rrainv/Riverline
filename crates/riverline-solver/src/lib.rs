//! Riverline Rust/WASM Solver Core (G1c)
//! Zero-dependency C-ABI WebAssembly exports for both Browser Web Workers and Node.js.

pub mod eval;
pub mod flop;
pub mod pot_share;
pub mod preflop;
pub mod pushfold;
pub mod river;
pub mod runouts;
pub mod threeway;
pub mod turn;

use river::{RiverNodeFlat, RiverSolverCore};
use std::alloc::{alloc, dealloc, Layout};
use std::slice;

#[no_mangle]
pub extern "C" fn wasm_solver_abi_version() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn wasm_eval_seven_codes(
    c0: u8,
    c1: u8,
    c2: u8,
    c3: u8,
    c4: u8,
    c5: u8,
    c6: u8,
) -> f64 {
    eval::evaluate_seven_codes([c0, c1, c2, c3, c4, c5, c6]) as f64
}

#[no_mangle]
pub extern "C" fn wasm_alloc_u8(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::array::<u8>(len).unwrap();
    unsafe { alloc(layout) }
}

#[no_mangle]
pub extern "C" fn wasm_free_u8(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::array::<u8>(len).unwrap();
    unsafe { dealloc(ptr, layout) };
}

#[no_mangle]
pub extern "C" fn wasm_alloc_u32(len: usize) -> *mut u32 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::array::<u32>(len).unwrap();
    unsafe { alloc(layout) as *mut u32 }
}

#[no_mangle]
pub extern "C" fn wasm_free_u32(ptr: *mut u32, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::array::<u32>(len).unwrap();
    unsafe { dealloc(ptr as *mut u8, layout) };
}

#[no_mangle]
pub extern "C" fn wasm_alloc_f64(len: usize) -> *mut f64 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::array::<f64>(len).unwrap();
    unsafe { alloc(layout) as *mut f64 }
}

#[no_mangle]
pub extern "C" fn wasm_free_f64(ptr: *mut f64, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::array::<f64>(len).unwrap();
    unsafe { dealloc(ptr as *mut u8, layout) };
}

/// Creates a heap-allocated `RiverSolverCore` and returns its opaque handle pointer.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn river_create(
    pot_bb: f64,
    rake_pct: f64,
    rake_cap_bb: f64,
    alpha: f64,
    beta: f64,
    gamma: f64,
    r: usize,
    card0_ptr: *const u8,
    card1_ptr: *const u8,
    scores_ptr: *const f64,
    oop_prior_ptr: *const f64,
    ip_prior_ptr: *const f64,
    num_buckets: usize,
    bucket_starts_ptr: *const u32,
    bucket_ends_ptr: *const u32,
    normalization_z: f64,
    num_nodes: usize,
    node_is_terminal_ptr: *const u8,
    node_player_ptr: *const u8,
    node_reason_ptr: *const u8,
    node_invest0_ptr: *const f64,
    node_invest1_ptr: *const f64,
    node_action_offset_ptr: *const u32,
    node_action_count_ptr: *const u32,
    total_actions: usize,
    action_next_node_ptr: *const u32,
) -> *mut RiverSolverCore {
    let card0 = slice::from_raw_parts(card0_ptr, r).to_vec();
    let card1 = slice::from_raw_parts(card1_ptr, r).to_vec();
    let scores = slice::from_raw_parts(scores_ptr, r).to_vec();
    let oop_prior = slice::from_raw_parts(oop_prior_ptr, r).to_vec();
    let ip_prior = slice::from_raw_parts(ip_prior_ptr, r).to_vec();
    let bucket_starts: Vec<usize> = slice::from_raw_parts(bucket_starts_ptr, num_buckets)
        .iter()
        .map(|&v| v as usize)
        .collect();
    let bucket_ends: Vec<usize> = slice::from_raw_parts(bucket_ends_ptr, num_buckets)
        .iter()
        .map(|&v| v as usize)
        .collect();

    let is_term = slice::from_raw_parts(node_is_terminal_ptr, num_nodes);
    let players = slice::from_raw_parts(node_player_ptr, num_nodes);
    let reasons = slice::from_raw_parts(node_reason_ptr, num_nodes);
    let inv0 = slice::from_raw_parts(node_invest0_ptr, num_nodes);
    let inv1 = slice::from_raw_parts(node_invest1_ptr, num_nodes);
    let offsets = slice::from_raw_parts(node_action_offset_ptr, num_nodes);
    let counts = slice::from_raw_parts(node_action_count_ptr, num_nodes);
    let act_next = if total_actions == 0 {
        &[]
    } else {
        slice::from_raw_parts(action_next_node_ptr, total_actions)
    };

    let mut nodes = Vec::with_capacity(num_nodes);
    for id in 0..num_nodes {
        let terminal = is_term[id] != 0;
        let off = offsets[id] as usize;
        let cnt = counts[id] as usize;
        let action_next = if terminal {
            Vec::new()
        } else {
            act_next[off..off + cnt].iter().map(|&v| v as usize).collect()
        };
        nodes.push(RiverNodeFlat {
            is_terminal: terminal,
            player: players[id],
            terminal_reason: reasons[id],
            invest0: inv0[id],
            invest1: inv1[id],
            action_next,
        });
    }

    let core = RiverSolverCore::new(
        pot_bb,
        rake_pct,
        rake_cap_bb,
        alpha,
        beta,
        gamma,
        card0,
        card1,
        scores,
        oop_prior,
        ip_prior,
        bucket_starts,
        bucket_ends,
        normalization_z,
        nodes,
    );
    Box::into_raw(Box::new(core))
}

#[no_mangle]
pub unsafe extern "C" fn river_set_lock(
    handle: *mut RiverSolverCore,
    node_id: u32,
    mat_ptr: *const f64,
    mat_len: usize,
) {
    if handle.is_null() || mat_ptr.is_null() || mat_len == 0 {
        return;
    }
    let core = &mut *handle;
    let mat = slice::from_raw_parts(mat_ptr, mat_len).to_vec();
    core.set_node_lock(node_id as usize, mat);
}

#[no_mangle]
pub unsafe extern "C" fn river_step(handle: *mut RiverSolverCore, count: u32) {
    if handle.is_null() {
        return;
    }
    (&mut *handle).step_iterations(count);
}

#[no_mangle]
pub unsafe extern "C" fn river_get_iteration(handle: *const RiverSolverCore) -> u32 {
    if handle.is_null() {
        return 0;
    }
    (&*handle).iteration()
}

/// Copies the average strategy for `node_id` into `out_ptr` (length `out_len`).
/// Returns the number of elements written.
#[no_mangle]
pub unsafe extern "C" fn river_copy_avg_strategy(
    handle: *const RiverSolverCore,
    node_id: u32,
    out_ptr: *mut f64,
    out_len: usize,
) -> usize {
    if handle.is_null() || out_ptr.is_null() {
        return 0;
    }
    let avg = (&*handle).avg_strategy_for_node(node_id as usize);
    let n = avg.len().min(out_len);
    let dst = slice::from_raw_parts_mut(out_ptr, n);
    dst.copy_from_slice(&avg[..n]);
    n
}

/// Writes 6 f64 values into `out6_ptr`:
/// `[oopEvBb, ipEvBb, oopBrEvBb, ipBrEvBb, exploitabilityBb, exploitabilityPctPot]`.
#[no_mangle]
pub unsafe extern "C" fn river_compute_best_response(
    handle: *mut RiverSolverCore,
    out6_ptr: *mut f64,
) {
    if handle.is_null() || out6_ptr.is_null() {
        return;
    }
    let br = (&mut *handle).compute_best_response();
    let dst = slice::from_raw_parts_mut(out6_ptr, 6);
    dst[0] = br.oop_ev_bb;
    dst[1] = br.ip_ev_bb;
    dst[2] = br.oop_br_ev_bb;
    dst[3] = br.ip_br_ev_bb;
    dst[4] = br.exploitability_bb;
    dst[5] = br.exploitability_pct_pot;
}

/// Writes exact per-combo root EVs (in bb) for OOP and IP into `out_oop_ptr` and `out_ip_ptr` (each length `r`).
#[no_mangle]
pub unsafe extern "C" fn river_compute_root_combo_evs(
    handle: *mut RiverSolverCore,
    out_oop_ptr: *mut f64,
    out_ip_ptr: *mut f64,
    r: usize,
) {
    if handle.is_null() || out_oop_ptr.is_null() || out_ip_ptr.is_null() || r == 0 {
        return;
    }
    let (oop_ev, ip_ev) = (&mut *handle).compute_root_combo_evs();
    let n = r.min(oop_ev.len()).min(ip_ev.len());
    slice::from_raw_parts_mut(out_oop_ptr, n).copy_from_slice(&oop_ev[..n]);
    slice::from_raw_parts_mut(out_ip_ptr, n).copy_from_slice(&ip_ev[..n]);
}

#[no_mangle]
pub unsafe extern "C" fn river_destroy(handle: *mut RiverSolverCore) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}
