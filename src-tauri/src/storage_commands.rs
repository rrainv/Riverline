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
pub const MAX_BACKUP_BYTES: usize = 16 * 1024 * 1024;
const MAX_META_SIDECAR_BYTES: u64 = 1024 * 1024;

pub fn validate_folder_path(folder: &str, allow_create: bool) -> Result<PathBuf, String> {
    let trimmed = folder.trim();
    if trimmed.is_empty() {
        return Err("Folder path cannot be empty".to_string());
    }
    if trimmed.starts_with(r"\\?\") || trimmed.starts_with(r"\\.\") {
        return Err("Folder path must not use a verbatim or device namespace prefix".to_string());
    }
    if trimmed.split(['\\', '/']).any(|seg| seg == "..") {
        return Err("Folder path must not contain parent directory traversal ('..')".to_string());
    }
    let path = Path::new(trimmed);
    for comp in path.components() {
        match comp {
            std::path::Component::ParentDir => {
                return Err("Folder path must not contain parent directory traversal ('..')".to_string());
            }
            std::path::Component::Prefix(p)
                if matches!(
                    p.kind(),
                    std::path::Prefix::Verbatim(_)
                        | std::path::Prefix::VerbatimUNC(_, _)
                        | std::path::Prefix::VerbatimDisk(_)
                        | std::path::Prefix::DeviceNS(_)
                ) =>
            {
                return Err("Folder path must not use a verbatim or device namespace prefix".to_string());
            }
            _ => {}
        }
    }
    if allow_create {
        if path.exists() {
            if !path.is_dir() {
                return Err(format!("Path '{}' is not a directory", path.display()));
            }
            return fs::canonicalize(path)
                .map_err(|e| format!("Could not resolve folder path: {e}"));
        }
        let mut missing_segments: Vec<std::ffi::OsString> = Vec::new();
        let mut cur = Some(path);
        let base = loop {
            match cur {
                Some(p) if p.as_os_str().is_empty() => {
                    let cwd = std::env::current_dir()
                        .map_err(|e| format!("Could not resolve current directory: {e}"))?;
                    break fs::canonicalize(&cwd)
                        .map_err(|e| format!("Could not canonicalize current directory: {e}"))?;
                }
                Some(p) if p.exists() => {
                    if !p.is_dir() {
                        return Err(format!("Ancestor path '{}' is not a directory", p.display()));
                    }
                    break fs::canonicalize(p)
                        .map_err(|e| format!("Could not canonicalize ancestor directory: {e}"))?;
                }
                Some(p) => {
                    if let Some(name) = p.file_name() {
                        missing_segments.push(name.to_os_string());
                        cur = p.parent();
                    } else {
                        return Err(format!(
                            "Root or drive does not exist for folder '{}'",
                            path.display()
                        ));
                    }
                }
                None => {
                    let cwd = std::env::current_dir()
                        .map_err(|e| format!("Could not resolve current directory: {e}"))?;
                    break fs::canonicalize(&cwd)
                        .map_err(|e| format!("Could not canonicalize current directory: {e}"))?;
                }
            }
        };
        let mut resolved = base;
        for seg in missing_segments.into_iter().rev() {
            resolved.push(seg);
        }
        Ok(resolved)
    } else if path.exists() {
        fs::canonicalize(path).map_err(|e| format!("Could not resolve folder path: {e}"))
    } else {
        Ok(path.to_path_buf())
    }
}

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

/// The `models` folder inside the app's bundled resources, if the installer shipped one with
/// at least one `.onnx` file. Windows can hand back a verbatim (`\\?\`) path; the folder
/// validators reject that prefix, so it is stripped here.
pub fn bundled_models_dir_from(resource_dir: &Path) -> Option<PathBuf> {
    let raw = resource_dir.to_string_lossy();
    let cleaned = raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string();
    let dir = Path::new(&cleaned).join("models");
    let has_model = fs::read_dir(&dir).ok()?.flatten().any(|e| {
        e.path().extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("onnx"))
    });
    has_model.then_some(dir)
}

#[tauri::command]
pub fn get_bundled_models_dir(app: tauri::AppHandle) -> Option<String> {
    let resource_dir = app.path().resource_dir().ok()?;
    bundled_models_dir_from(&resource_dir).map(|p| p.to_string_lossy().to_string())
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
    let dir = validate_folder_path(&folder, true)?;
    if json_payload.len() > MAX_BACKUP_BYTES {
        return Err(format!(
            "Backup payload exceeds maximum size of {} bytes (got {})",
            MAX_BACKUP_BYTES,
            json_payload.len()
        ));
    }
    let parsed: serde_json::Value = serde_json::from_str(&json_payload)
        .map_err(|e| format!("Backup payload is not valid JSON: {e}"))?;
    if !parsed.is_object() {
        return Err("Backup payload must be a JSON object".to_string());
    }
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Could not create folder: {e}"))?;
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
    let dir = validate_folder_path(&folder, false)?;
    let target = dir.join(BACKUP_FILE_NAME);
    if !target.exists() {
        return Ok(None);
    }
    let meta = fs::metadata(&target)
        .map_err(|e| format!("Failed inspecting backup file: {e}"))?;
    if meta.len() > MAX_BACKUP_BYTES as u64 {
        return Err(format!(
            "Backup file exceeds maximum size of {} bytes (got {})",
            MAX_BACKUP_BYTES,
            meta.len()
        ));
    }
    let raw = fs::read_to_string(&target)
        .map_err(|e| format!("Failed reading backup file: {e}"))?;
    Ok(Some(raw))
}

#[tauri::command]
pub fn scan_models_folder(folder: String) -> Result<Vec<DetectedOnnxModel>, String> {
    let dir = validate_folder_path(&folder, false)?;
    if !dir.exists() || !dir.is_dir() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&dir).map_err(|e| format!("Failed reading folder: {e}"))?;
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
        // The second half of a two-part network is loaded with its first half, never on its own.
        if file_name.to_ascii_lowercase().ends_with(".pass.onnx") {
            continue;
        }
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);

        // Optional sidecar metadata (`<stem>.meta.json`) written by `tools/train_turn_mlp.py`
        let meta_path = path.with_extension("meta.json");
        let (abstraction_id, train_spots, val_wmae_pct) = if meta_path.exists()
            && meta_path
                .metadata()
                .map(|m| m.len() <= MAX_META_SIDECAR_BYTES)
                .unwrap_or(false)
        {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TempDirGuard {
        path: PathBuf,
    }

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            let n = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "riverline_storage_test_{}_{}_{}",
                std::process::id(),
                n,
                label
            ));
            fs::create_dir_all(&path).unwrap();
            Self { path }
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn bundled_models_dir_needs_an_onnx_file_and_survives_a_verbatim_prefix() {
        let guard = TempDirGuard::new("bundled");
        assert!(bundled_models_dir_from(&guard.path).is_none());
        let models = guard.path.join("models");
        fs::create_dir_all(&models).unwrap();
        assert!(bundled_models_dir_from(&guard.path).is_none());
        fs::write(models.join("student_int8.onnx"), b"x").unwrap();
        assert_eq!(bundled_models_dir_from(&guard.path), Some(models.clone()));
        let verbatim = PathBuf::from(format!(r"\\?\{}", guard.path.display()));
        assert_eq!(bundled_models_dir_from(&verbatim), Some(models));
    }

    #[test]
    fn rejects_empty_and_traversal_paths() {
        assert!(validate_folder_path("", true).is_err());
        assert!(validate_folder_path("   \t\n ", false).is_err());
        assert!(validate_folder_path("../escape", true).is_err());
        assert!(validate_folder_path("foo/../bar", false).is_err());
        assert!(validate_folder_path(r"\\?\C:\foo/../bar", true).is_err());
        assert!(validate_folder_path(r"\\.\pipe\foo", false).is_err());

        assert!(write_backup_file("../escape".to_string(), "{}".to_string()).is_err());
        assert!(write_backup_file(r"\\?\C:\foo/../bar".to_string(), "{}".to_string()).is_err());
        assert!(read_backup_file(r"\\.\pipe\foo".to_string()).is_err());
        assert!(read_backup_file("../escape".to_string()).is_err());
        assert!(scan_models_folder("../escape".to_string()).is_err());
    }

    #[test]
    fn rejects_non_object_json_and_oversized_write() {
        let dir = TempDirGuard::new("bad_payload");
        let folder = dir.path.to_string_lossy().to_string();

        assert!(write_backup_file(folder.clone(), "[]".to_string()).is_err());
        assert!(write_backup_file(folder.clone(), "\"hello\"".to_string()).is_err());
        assert!(write_backup_file(folder.clone(), "123".to_string()).is_err());
        assert!(write_backup_file(folder.clone(), "{not-json".to_string()).is_err());

        let oversized = format!("{{\"k\":\"{}\"}}", "a".repeat(MAX_BACKUP_BYTES));
        assert!(oversized.len() > MAX_BACKUP_BYTES);
        assert!(write_backup_file(folder, oversized).is_err());
    }

    #[test]
    fn rejects_oversized_backup_file_on_read() {
        let dir = TempDirGuard::new("oversized_read");
        let target = dir.path.join(BACKUP_FILE_NAME);
        {
            let f = fs::File::create(&target).unwrap();
            f.set_len((MAX_BACKUP_BYTES as u64) + 1).unwrap();
        }
        let err = read_backup_file(dir.path.to_string_lossy().to_string()).unwrap_err();
        assert!(err.contains("maximum size"), "{err}");
    }

    #[test]
    fn nested_folder_creation_and_roundtrip_and_scan() {
        let dir = TempDirGuard::new("roundtrip");
        let nested = dir.path.join("level1").join("level2").join("backups");
        let folder = nested.to_string_lossy().to_string();

        // Reading nonexistent valid folder returns Ok(None)
        assert_eq!(read_backup_file(folder.clone()).unwrap(), None);

        let payload = r#"{"schema":1,"events":[{"seq":1}]}"#.to_string();
        let written_path = write_backup_file(folder.clone(), payload.clone()).unwrap();
        assert!(Path::new(&written_path).exists());

        let read_back = read_backup_file(folder.clone()).unwrap().unwrap();
        assert_eq!(read_back, payload);

        // Second write rotates prev1/prev
        let payload2 = r#"{"schema":1,"events":[{"seq":2}]}"#.to_string();
        write_backup_file(folder.clone(), payload2.clone()).unwrap();
        assert_eq!(read_backup_file(folder.clone()).unwrap().unwrap(), payload2);
        assert!(nested.join(BACKUP_PREV_NAME).exists());

        // Scan models folder detects .onnx + .meta.json
        fs::write(nested.join("turn_mlp_v1.onnx"), b"fake-onnx").unwrap();
        fs::write(nested.join("turn_mlp_v1.pass.onnx"), b"second half, not a model").unwrap();
        fs::write(
            nested.join("turn_mlp_v1.meta.json"),
            r#"{"abstraction_id":2,"train_spots":50000,"val_wmae_pct_pot":3.1}"#,
        )
        .unwrap();
        let models = scan_models_folder(folder).unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].file_name, "turn_mlp_v1.onnx");
        assert_eq!(models[0].abstraction_id, Some(2));
        assert_eq!(models[0].train_spots, Some(50000));
        assert_eq!(models[0].val_wmae_pct, Some(3.1));
    }
}
