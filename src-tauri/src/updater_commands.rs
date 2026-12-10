use serde::Serialize;
#[cfg(feature = "updater")]
use tauri_plugin_updater::UpdaterExt;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub configured: bool,
}

#[cfg(feature = "updater")]
#[tauri::command]
pub async fn check_for_update(app: tauri::AppHandle) -> Result<DesktopUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let updater = match app.updater() {
        Ok(u) => u,
        Err(_) => {
            return Ok(DesktopUpdateInfo {
                available: false,
                current_version,
                latest_version: None,
                notes: None,
                configured: false,
            });
        }
    };

    match updater.check().await {
        Ok(Some(update)) => Ok(DesktopUpdateInfo {
            available: true,
            current_version,
            latest_version: Some(update.version.clone()),
            notes: update.body.clone(),
            configured: true,
        }),
        Ok(None) => Ok(DesktopUpdateInfo {
            available: false,
            current_version,
            latest_version: None,
            notes: None,
            configured: true,
        }),
        Err(e) => Err(format!("Update check failed: {e}")),
    }
}

#[cfg(not(feature = "updater"))]
#[tauri::command]
pub async fn check_for_update(app: tauri::AppHandle) -> Result<DesktopUpdateInfo, String> {
    Ok(DesktopUpdateInfo {
        available: false,
        current_version: app.package_info().version.to_string(),
        latest_version: None,
        notes: None,
        configured: false,
    })
}

#[cfg(feature = "updater")]
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<bool, String> {
    let updater = app
        .updater()
        .map_err(|e| format!("Updater is not configured in this build: {e}"))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("Update check failed: {e}"))?
    else {
        return Ok(false);
    };

    update
        .download_and_install(|_chunk_len, _content_len| {}, || {})
        .await
        .map_err(|e| format!("Failed to install update: {e}"))?;

    app.restart();
}

#[cfg(not(feature = "updater"))]
#[tauri::command]
pub async fn install_update(_app: tauri::AppHandle) -> Result<bool, String> {
    Err("Updater is disabled in local dev builds. Build with --features updater for signed releases.".to_string())
}
