//! LifeOS desktop shell.
//!
//! A thin Tauri wrapper: it hosts the same React application the PWA serves
//! and adds the three capabilities a browser tab cannot have — real
//! filesystem access to folders the user grants, a local SQLite database, and
//! the operating system's credential store.
//!
//! The interesting logic lives in `lifeos-indexer` and `lifeos-store`, which
//! are plain libraries with no Tauri dependency and are unit-tested on their
//! own.

mod commands;
mod net;
mod receiver;
mod secrets;
mod state;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."));
            std::fs::create_dir_all(&data_dir).ok();
            app.manage(AppState::new(data_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // filesystem
            commands::index_directory_command,
            commands::read_text_file,
            commands::write_text_file,
            commands::file_checksum,
            commands::grant_directory,
            commands::revoke_directory,
            commands::granted_directories,
            commands::watch_directory,
            commands::unwatch_directory,
            // native http + extension receiver
            commands::http_fetch,
            commands::http_allowed_hosts,
            commands::receiver_start,
            commands::receiver_stop,
            commands::receiver_status,
            commands::receiver_take_captures,
            // store
            commands::store_init,
            commands::store_close,
            commands::store_get,
            commands::store_list,
            commands::store_count,
            commands::store_put,
            commands::store_put_many,
            commands::store_delete,
            commands::store_delete_many,
            commands::store_clear,
            commands::store_meta_get,
            commands::store_meta_set,
            commands::store_search,
            commands::store_purge_source,
            commands::store_size_bytes,
            // secrets
            commands::secret_get,
            commands::secret_set,
            commands::secret_delete,
            commands::secret_list,
            commands::secret_delete_for_connector,
        ])
        .run(tauri::generate_context!())
        .expect("LifeOS konnte nicht gestartet werden");
}
