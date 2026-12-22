use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::connections::{Error, Result};

/// The update found, then its verified installer, kept until the user installs it.
#[derive(Default)]
pub struct Pending(Mutex<Option<(Update, Vec<u8>)>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    release_notes: Option<String>,
    /// In milliseconds, as JavaScript dates use.
    release_date: Option<i64>,
}

fn failed(error: impl ToString) -> Error {
    Error::new("update_failed", error.to_string())
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    pending: State<'_, Pending>,
) -> Result<Option<UpdateInfo>> {
    if cfg!(debug_assertions) {
        return Ok(None);
    }
    let updater = app.updater().map_err(failed)?;
    let Some(update) = updater.check().await.map_err(failed)? else {
        return Ok(None);
    };
    let info = UpdateInfo {
        version: update.version.clone(),
        release_notes: update.body.clone(),
        release_date: update.date.map(|date| date.unix_timestamp() * 1000),
    };
    *pending.0.lock().unwrap() = Some((update, Vec::new()));
    Ok(Some(info))
}

#[tauri::command]
pub async fn update_download(pending: State<'_, Pending>) -> Result<()> {
    let update = pending
        .0
        .lock()
        .unwrap()
        .as_ref()
        .map(|(update, _)| update.clone());
    let update = update.ok_or_else(|| failed("no update was found"))?;
    let installer = update.download(|_, _| {}, || {}).await.map_err(failed)?;
    *pending.0.lock().unwrap() = Some((update, installer));
    Ok(())
}

/// Does not return when it works: the app restarts in the new version.
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>) -> Result<()> {
    let update = pending.0.lock().unwrap().clone();
    let (update, installer) = update.ok_or_else(|| failed("no update was found"))?;
    update.install(installer).map_err(failed)?;
    app.restart()
}
