use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedWindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn state_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("window_state.json"))
}

pub fn restore_window_state(app: &AppHandle, win: &WebviewWindow) {
    let Some(path) = state_path(app) else {
        return;
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return;
    };
    let Ok(saved) = serde_json::from_str::<SavedWindowState>(&raw) else {
        return;
    };
    // Guard against corrupt or off-screen bounds
    if saved.width >= 900 && saved.height >= 600 && saved.width <= 7680 && saved.height <= 4320 {
        let _ = win.set_size(PhysicalSize::new(saved.width, saved.height));
        if saved.x > -4000 && saved.x < 8000 && saved.y > -2000 && saved.y < 4000 {
            let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
        }
    }
    if saved.maximized {
        let _ = win.maximize();
    } else {
        let _ = win.unmaximize();
    }
}

pub fn save_window_state(app: &AppHandle, win: &WebviewWindow) {
    let Some(path) = state_path(app) else {
        return;
    };
    let maximized = win.is_maximized().unwrap_or(false);
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let Ok(size) = win.outer_size() else {
        return;
    };
    if size.width < 900 || size.height < 600 {
        return;
    }
    let payload = SavedWindowState {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized,
    };
    if let Ok(json) = serde_json::to_string(&payload) {
        let _ = fs::write(path, json);
    }
}
