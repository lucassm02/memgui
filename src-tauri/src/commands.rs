use serde_json::Value;
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::{
    connections::{Connections, Error, NewConnection, Result},
    keys::{self, ImportItem, KeyPayload, KeyTtl},
    storage::{Item, Storage},
};

#[tauri::command]
pub async fn connection_create(
    connections: State<'_, Connections>,
    connection: NewConnection,
) -> Result<Value> {
    connections.create(connection).await
}

#[tauri::command]
pub async fn connection_status(connections: State<'_, Connections>, id: String) -> Result<Value> {
    connections.status(&id).await
}

#[tauri::command]
pub async fn connection_delete(connections: State<'_, Connections>, id: String) -> Result<Value> {
    connections.delete(&id)
}

#[tauri::command]
pub async fn keys_list(
    connections: State<'_, Connections>,
    id: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<KeyPayload>> {
    keys::list(&connections, &id, &query, limit).await
}

#[tauri::command]
pub async fn keys_count(connections: State<'_, Connections>, id: String) -> Result<u64> {
    keys::count(&connections, &id).await
}

#[tauri::command]
pub async fn keys_flush(connections: State<'_, Connections>, id: String) -> Result<()> {
    keys::flush(&connections, &id).await
}

#[tauri::command]
pub async fn key_get(
    connections: State<'_, Connections>,
    id: String,
    key: String,
) -> Result<String> {
    keys::get(&connections, &id, &key).await
}

#[tauri::command]
pub async fn key_set(
    connections: State<'_, Connections>,
    id: String,
    key: String,
    value: String,
    expires: Option<u32>,
) -> Result<()> {
    keys::set(&connections, &id, &key, value, expires.unwrap_or(0)).await
}

#[tauri::command]
pub async fn key_delete(
    connections: State<'_, Connections>,
    id: String,
    key: String,
) -> Result<()> {
    keys::delete(&connections, &id, &key).await
}

#[tauri::command]
pub async fn dump_select(
    connections: State<'_, Connections>,
    id: String,
    query: String,
) -> Result<Vec<KeyTtl>> {
    keys::select(&connections, &id, &query).await
}

#[tauri::command]
pub async fn dump_read(
    connections: State<'_, Connections>,
    id: String,
    keys: Vec<KeyTtl>,
) -> Result<Vec<KeyPayload>> {
    keys::read(&connections, &id, &keys).await
}

/// Writes only where the user chooses. Returns whether they chose a place.
#[tauri::command]
pub async fn dump_save(window: WebviewWindow, name: String, contents: String) -> Result<bool> {
    let dialog = window.dialog().file().set_parent(&window);
    let file = dialog
        .set_file_name(name)
        .add_filter("JSON", &["json"])
        .blocking_save_file();
    let Some(file) = file else {
        return Ok(false);
    };
    let failed = |error: String| Error::new("save_failed", error);
    let path = file
        .into_path()
        .map_err(|error| failed(error.to_string()))?;
    std::fs::write(path, contents).map_err(|error| failed(error.to_string()))?;
    Ok(true)
}

#[tauri::command]
pub async fn import_batch(
    connections: State<'_, Connections>,
    id: String,
    items: Vec<ImportItem>,
) -> Result<Vec<String>> {
    keys::import(&connections, &id, items).await
}

#[tauri::command]
pub async fn import_finish(
    connections: State<'_, Connections>,
    id: String,
    keys: Vec<String>,
) -> Result<()> {
    keys::index(&connections, &id, keys).await
}

// Deriving the key from the password takes a while, so these stay off the main thread.

#[tauri::command(async)]
pub fn storage_encryption_enabled(storage: State<'_, Storage>) -> Result<bool> {
    storage.is_encrypted()
}

#[tauri::command(async)]
pub fn storage_set_encryption(
    storage: State<'_, Storage>,
    enabled: bool,
    password: String,
) -> Result<bool> {
    storage.set_encryption(enabled, &password)?;
    Ok(enabled)
}

#[tauri::command(async)]
pub fn storage_list(storage: State<'_, Storage>, password: String) -> Result<Vec<Item>> {
    storage.list(&password)
}

#[tauri::command(async)]
pub fn storage_get(storage: State<'_, Storage>, password: String, key: String) -> Result<Value> {
    storage.get(&password, &key)
}

#[tauri::command(async)]
pub fn storage_put(
    storage: State<'_, Storage>,
    password: String,
    key: String,
    value: Value,
) -> Result<()> {
    storage.put(&password, &key, value)
}

#[tauri::command(async)]
pub fn storage_delete(storage: State<'_, Storage>, password: String, key: String) -> Result<()> {
    storage.delete(&password, &key)
}
