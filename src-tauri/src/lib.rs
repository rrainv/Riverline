pub mod kept_solves;
pub mod lan_companion;
pub mod onnx_slot;
pub mod request_guard;
pub mod solve_progress;
pub mod solver_commands;
#[cfg(feature = "ort-runtime")]
mod split_oracle;
pub mod storage_commands;
pub mod updater_commands;
pub mod window_state;

use lan_companion::LanCompanionState;
use solver_commands::NativeSolverState;
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(NativeSolverState::default())
        .manage(LanCompanionState::default())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                window_state::restore_window_state(app.handle(), &win);
            }
            let solves = app.path().app_local_data_dir()?.join("solves");
            app.manage(kept_solves::KeptSolves::new(solves));
            Ok(())
        })
        .on_window_event(|win, event| {
            if matches!(event, WindowEvent::CloseRequested { .. }) {
                if let Some(wv) = win.app_handle().get_webview_window(win.label()) {
                    window_state::save_window_state(win.app_handle(), &wv);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            lan_companion::start_lan_companion,
            lan_companion::update_lan_companion,
            lan_companion::stop_lan_companion,
            solver_commands::get_native_capabilities,
            solver_commands::solve_river_native,
            solver_commands::inspect_native_river_node,
            solver_commands::solve_river_three_native,
            solver_commands::inspect_native_river_three_node,
            solver_commands::solve_turn_native,
            solver_commands::inspect_native_turn_node,
            solver_commands::inspect_native_turn_node_evs,
            solver_commands::load_turn_model_native,
            solver_commands::solve_flop_neural_native,
            solver_commands::inspect_native_flop_node,
            solver_commands::inspect_native_flop_node_evs,
            solver_commands::solve_pushfold_native,
            solver_commands::compute_runouts_native,
            solver_commands::cancel_native_solve,
            solver_commands::native_solve_progress,
            kept_solves::list_kept_solves,
            kept_solves::describe_kept_solve,
            kept_solves::open_kept_solve,
            kept_solves::restore_kept_solve,
            kept_solves::pin_kept_solve,
            kept_solves::remove_kept_solves,
            kept_solves::set_kept_solves_limit,
            kept_solves::space_used,
            storage_commands::get_default_models_dir,
            storage_commands::get_bundled_models_dir,
            storage_commands::pick_sync_folder,
            storage_commands::write_backup_file,
            storage_commands::read_backup_file,
            storage_commands::scan_models_folder,
            updater_commands::check_for_update,
            updater_commands::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Riverline Desktop");
}
