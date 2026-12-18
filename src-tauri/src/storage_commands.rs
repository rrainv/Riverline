//! Native Desktop synced backup & ONNX model folder commands.
//! Keeps WebView2 IndexedDB as primary live storage (100% parity with web) while
//! letting the user save/restore `riverline-backup.json` and auto-detect `turn_mlp_*.onnx`
//! models inside any local or cloud-synced folder (OneDrive / Google Drive).

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const BACKUP_FILE_NAME: &str = "riverline-backup.json";
const BACKUP_PREV_NAME: &str = "riverline-backup.prev.json";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedOnnxModel {
    pub file_name: String,
    pub full_path: String,
    pub size_bytes: u64,
    pub abstraction_id: Option<u32>,
    pub train_spots: Option<u64>,
    pub val_wmae_pct: Option<f64>,
}

#[tauri::command]
pub fn get_default_models_dir(app: tauri::AppHandle) -> Result<String, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve AppData directory: {e}"))?;
    let models_dir = base.join("models");
    if !models_dir.exists() {
        fs::create_dir_all(&models_dir)
            .map_err(|e| format!("Could not create models directory: {e}"))?;
    }
    Ok(models_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn pick_sync_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder();
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
pub fn write_backup_file(folder: String, json_payload: String) -> Result<String, String> {
    let dir = Path::new(&folder);
    if !dir.exists() {
        fs::create_dir_all(dir).map_err(|e| format!("Could not create folder: {e}"))?;
    }
    let target = dir.join(BACKUP_FILE_NAME);
    let prev = dir.join(BACKUP_PREV_NAME);
    if target.exists() {
        // Rotate 5 rolling snapshots so accidental overwrites are always recoverable
        for slot in (1..=4).rev() {
            let older = dir.join(format!("riverline-backup.prev{slot}.json"));
            let next_older = dir.join(format!("riverline-backup.prev{}.json", slot + 1));
            if older.exists() {
                let _ = fs::rename(&older, &next_older);
            }
        }
        let _ = fs::copy(&target, dir.join("riverline-backup.prev1.json"));
        let _ = fs::copy(&target, &prev);
    }
    let tmp = dir.join("riverline-backup.tmp.json");
    fs::write(&tmp, json_payload.as_bytes())
        .map_err(|e| format!("Failed writing temporary backup: {e}"))?;
    fs::rename(&tmp, &target).map_err(|e| format!("Failed finalizing backup file: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn read_backup_file(folder: String) -> Result<Option<String>, String> {
    let target = Path::new(&folder).join(BACKUP_FILE_NAME);
    if !target.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&target)
        .map_err(|e| format!("Failed reading backup file: {e}"))?;
    Ok(Some(raw))
}

#[tauri::command]
pub fn scan_models_folder(folder: String) -> Result<Vec<DetectedOnnxModel>, String> {
    let dir = Path::new(&folder);
    if !dir.exists() || !dir.is_dir() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed reading folder: {e}"))?;
    let mut found = Vec::new();

    for entry in entries.flatten() {
        let path: PathBuf = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        if !ext.eq_ignore_ascii_case("onnx") {
            continue;
        }
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("model.onnx")
            .to_string();
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);

        // Optional sidecar metadata (`<stem>.meta.json`) written by `tools/train_turn_mlp.py`
        let meta_path = path.with_extension("meta.json");
        let (abstraction_id, train_spots, val_wmae_pct) = if meta_path.exists() {
            fs::read_to_string(&meta_path)
                .ok()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .map(|v| {
                    (
                        v.get("abstraction_id").and_then(|x| x.as_u64()).map(|x| x as u32),
                        v.get("train_spots").and_then(|x| x.as_u64()),
                        v.get("val_wmae_pct_pot").and_then(|x| x.as_f64()),
                    )
                })
                .unwrap_or((None, None, None))
        } else {
            (None, None, None)
        };

        found.push(DetectedOnnxModel {
            file_name,
            full_path: path.to_string_lossy().to_string(),
            size_bytes,
            abstraction_id,
            train_spots,
            val_wmae_pct,
        });
    }

    found.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(found)
}
