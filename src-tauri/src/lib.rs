use std::path::PathBuf;

use tauri::Manager;

mod commands;
pub mod connections;
pub mod keys;
pub mod memcached;
mod query;
mod ssh;
pub mod storage;
mod updater;

/// The same folder the Electron version uses, so saved connections are kept.
fn data_dir(app: &tauri::App) -> tauri::Result<PathBuf> {
    match std::env::var_os("MEMGUI_DATA_DIR") {
        Some(dir) if !dir.is_empty() => Ok(dir.into()),
        _ => Ok(app.path().config_dir()?.join("MemGUI")),
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(connections::Connections::default())
        .manage(updater::Pending::default())
        .setup(|app| {
            app.manage(storage::Storage::new(data_dir(app)?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::connection_create,
            commands::connection_status,
            commands::connection_delete,
            commands::keys_list,
            commands::keys_count,
            commands::keys_flush,
            commands::key_get,
            commands::key_set,
            commands::key_delete,
            commands::dump_select,
            commands::dump_read,
            commands::dump_save,
            commands::import_batch,
            commands::import_finish,
            commands::storage_encryption_enabled,
            commands::storage_set_encryption,
            commands::storage_list,
            commands::storage_get,
            commands::storage_put,
            commands::storage_delete,
            updater::update_check,
            updater::update_download,
            updater::update_install,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start MemGUI");
}
