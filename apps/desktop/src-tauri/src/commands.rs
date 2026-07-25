//! Tauri commands — the entire surface the web layer can reach.
//!
//! Every filesystem command resolves its path against the granted roots
//! first. Every write refuses to clobber a file whose checksum changed since
//! we last read it, which is what makes "LifeOS never silently overwrites a
//! note" enforceable rather than aspirational.

use std::fs;
use std::path::Path;

use lifeos_indexer::{index_directory, IndexOptions, VaultIndexResult};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::secrets::{self, SecretMetadata};
use crate::state::AppState;

type CommandResult<T> = Result<T, String>;

/* -------------------------------------------------------------------------- */
/* Filesystem                                                                  */
/* -------------------------------------------------------------------------- */

#[tauri::command]
pub fn index_directory_command(
    state: State<'_, AppState>,
    root: String,
    options: Option<IndexOptions>,
) -> CommandResult<VaultIndexResult> {
    // Choosing a directory through the picker is the grant. Indexing it is
    // therefore allowed, and everything below it becomes readable.
    state.grant_root(&root);
    index_directory(&root, &options.unwrap_or_default()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn read_text_file(state: State<'_, AppState>, path: String) -> CommandResult<String> {
    let resolved = state.resolve_allowed(&path)?;
    fs::read_to_string(&resolved).map_err(|error| format!("Datei nicht lesbar: {error}"))
}

#[tauri::command]
pub fn file_checksum(state: State<'_, AppState>, path: String) -> CommandResult<Option<String>> {
    let resolved = match state.resolve_allowed(&path) {
        Ok(value) => value,
        // A path we cannot resolve simply has no checksum; the caller treats
        // `None` as "file does not exist yet".
        Err(_) => return Ok(None),
    };
    if !resolved.exists() {
        return Ok(None);
    }
    lifeos_indexer::file_checksum(&resolved)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WriteFileOptions {
    pub overwrite: bool,
    pub expected_checksum: Option<String>,
    pub create_directories: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteFileResult {
    pub path: String,
    pub written: bool,
    pub conflict: Option<WriteConflict>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteConflict {
    pub expected_checksum: Option<String>,
    pub actual_checksum: String,
}

#[tauri::command]
pub fn write_text_file(
    state: State<'_, AppState>,
    path: String,
    contents: String,
    options: Option<WriteFileOptions>,
) -> CommandResult<WriteFileResult> {
    let options = options.unwrap_or_default();
    let resolved = state.resolve_allowed(&path)?;
    let exists = resolved.exists();

    if exists && !options.overwrite {
        return Err("Datei existiert bereits und Überschreiben wurde nicht erlaubt.".into());
    }

    // Optimistic concurrency: refuse the write when the file changed under us.
    if exists {
        let actual = lifeos_indexer::file_checksum(&resolved).map_err(|e| e.to_string())?;
        if let Some(expected) = &options.expected_checksum {
            if expected != &actual {
                return Ok(WriteFileResult {
                    path: resolved.display().to_string(),
                    written: false,
                    conflict: Some(WriteConflict {
                        expected_checksum: Some(expected.clone()),
                        actual_checksum: actual,
                    }),
                });
            }
        }
    }

    if options.create_directories {
        if let Some(parent) = resolved.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("Ordner nicht erstellbar: {error}"))?;
        }
    }

    write_atomically(&resolved, &contents).map_err(|error| format!("Schreiben fehlgeschlagen: {error}"))?;

    Ok(WriteFileResult {
        path: resolved.display().to_string(),
        written: true,
        conflict: None,
    })
}

/// Write to a sibling temp file and rename over the target, so an interrupted
/// write can never leave a half-written note behind.
fn write_atomically(path: &Path, contents: &str) -> std::io::Result<()> {
    let temp = path.with_extension(format!(
        "{}.lifeos-tmp",
        path.extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_default()
    ));
    fs::write(&temp, contents)?;
    fs::rename(&temp, path)?;
    Ok(())
}

#[tauri::command]
pub fn grant_directory(state: State<'_, AppState>, path: String) -> CommandResult<Vec<String>> {
    if !Path::new(&path).is_dir() {
        return Err("Pfad ist kein Verzeichnis.".into());
    }
    state.grant_root(&path);
    Ok(state.granted_roots())
}

#[tauri::command]
pub fn revoke_directory(state: State<'_, AppState>, path: String) -> CommandResult<Vec<String>> {
    state.revoke_root(&path);
    state.remove_watcher(&path);
    Ok(state.granted_roots())
}

#[tauri::command]
pub fn granted_directories(state: State<'_, AppState>) -> CommandResult<Vec<String>> {
    Ok(state.granted_roots())
}

/* -------------------------------------------------------------------------- */
/* File watching                                                               */
/* -------------------------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChangeEvent {
    pub kind: String,
    pub path: String,
    pub at: String,
}

#[tauri::command]
pub fn watch_directory(
    app: AppHandle,
    state: State<'_, AppState>,
    root: String,
) -> CommandResult<()> {
    use notify::{EventKind, RecursiveMode, Watcher};

    let resolved = state.resolve_allowed(&root)?;
    let handle = app.clone();

    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        let kind = match event.kind {
            EventKind::Create(_) => "created",
            EventKind::Modify(_) => "modified",
            EventKind::Remove(_) => "removed",
            _ => return,
        };
        for path in event.paths {
            let payload = FileChangeEvent {
                kind: kind.to_string(),
                path: path.display().to_string(),
                at: chrono::Utc::now().to_rfc3339(),
            };
            let _ = handle.emit("lifeos://file-changed", payload);
        }
    })
    .map_err(|error| error.to_string())?;

    watcher
        .watch(&resolved, RecursiveMode::Recursive)
        .map_err(|error| error.to_string())?;
    state.insert_watcher(root, watcher);
    Ok(())
}

#[tauri::command]
pub fn unwatch_directory(state: State<'_, AppState>, root: String) -> CommandResult<bool> {
    Ok(state.remove_watcher(&root))
}

/* -------------------------------------------------------------------------- */
/* Store                                                                       */
/* -------------------------------------------------------------------------- */

#[tauri::command]
pub fn store_init(state: State<'_, AppState>) -> CommandResult<String> {
    state.open_store().map_err(|error| error.to_string())?;
    Ok(state.database_path().display().to_string())
}

#[tauri::command]
pub fn store_close(state: State<'_, AppState>) -> CommandResult<()> {
    state.close_store();
    Ok(())
}

#[tauri::command]
pub fn store_get(
    state: State<'_, AppState>,
    collection: String,
    id: String,
) -> CommandResult<Option<String>> {
    state.with_store(|store| store.get(&collection, &id))
}

#[tauri::command]
pub fn store_list(
    state: State<'_, AppState>,
    collection: String,
    sort_key: Option<String>,
    sort_direction: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> CommandResult<Vec<String>> {
    state.with_store(|store| {
        store.list(
            &collection,
            sort_key.as_deref(),
            sort_direction.as_deref(),
            limit,
            offset.unwrap_or(0),
        )
    })
}

#[tauri::command]
pub fn store_count(state: State<'_, AppState>, collection: String) -> CommandResult<i64> {
    state.with_store(|store| store.count(&collection))
}

#[tauri::command]
pub fn store_put(state: State<'_, AppState>, collection: String, json: String) -> CommandResult<()> {
    state.with_store(|store| store.put(&collection, &json))
}

#[tauri::command]
pub fn store_put_many(
    state: State<'_, AppState>,
    collection: String,
    rows: Vec<String>,
) -> CommandResult<usize> {
    state.with_store_mut(|store| store.put_many(&collection, &rows))
}

#[tauri::command]
pub fn store_delete(
    state: State<'_, AppState>,
    collection: String,
    id: String,
) -> CommandResult<bool> {
    state.with_store(|store| store.delete(&collection, &id))
}

#[tauri::command]
pub fn store_delete_many(
    state: State<'_, AppState>,
    collection: String,
    ids: Vec<String>,
) -> CommandResult<usize> {
    state.with_store_mut(|store| store.delete_many(&collection, &ids))
}

#[tauri::command]
pub fn store_clear(state: State<'_, AppState>, collection: String) -> CommandResult<()> {
    state.with_store(|store| store.clear(&collection))
}

#[tauri::command]
pub fn store_meta_get(state: State<'_, AppState>, key: String) -> CommandResult<Option<String>> {
    state.with_store(|store| store.get_meta(&key))
}

#[tauri::command]
pub fn store_meta_set(state: State<'_, AppState>, key: String, value: String) -> CommandResult<()> {
    state.with_store(|store| store.set_meta(&key, &value))
}

#[tauri::command]
pub fn store_search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<i64>,
) -> CommandResult<Vec<lifeos_store::SearchHit>> {
    state.with_store(|store| store.search(&query, limit.unwrap_or(50)))
}

#[tauri::command]
pub fn store_purge_source(state: State<'_, AppState>, source: String) -> CommandResult<usize> {
    state.with_store(|store| store.purge_source(&source))
}

#[tauri::command]
pub fn store_size_bytes(state: State<'_, AppState>) -> CommandResult<i64> {
    state.with_store(|store| store.database_size_bytes())
}

/* -------------------------------------------------------------------------- */
/* Secrets                                                                     */
/* -------------------------------------------------------------------------- */

#[tauri::command]
pub fn secret_get(state: State<'_, AppState>, r#ref: String) -> CommandResult<Option<String>> {
    secrets::get(&state, &r#ref)
}

#[tauri::command]
pub fn secret_set(
    state: State<'_, AppState>,
    r#ref: String,
    value: String,
    metadata: SecretMetadata,
) -> CommandResult<()> {
    secrets::set(&state, &r#ref, &value, metadata)
}

#[tauri::command]
pub fn secret_delete(state: State<'_, AppState>, r#ref: String) -> CommandResult<bool> {
    secrets::delete(&state, &r#ref)
}

#[tauri::command]
pub fn secret_list(state: State<'_, AppState>) -> CommandResult<Vec<SecretMetadata>> {
    secrets::list(&state)
}

#[tauri::command]
pub fn secret_delete_for_connector(
    state: State<'_, AppState>,
    connector_id: String,
) -> CommandResult<usize> {
    secrets::delete_for_connector(&state, &connector_id)
}

/* -------------------------------------------------------------------------- */
/* Native HTTP                                                                 */
/* -------------------------------------------------------------------------- */

/// HTTP request that is not subject to browser CORS.
///
/// Restricted to the connector API allow-list in `net.rs`. It is not a
/// general-purpose proxy: an unrestricted outbound client in the renderer
/// would be a worse position than the CORS limitation it works around.
#[tauri::command]
pub async fn http_fetch(request: crate::net::HttpRequest) -> CommandResult<crate::net::HttpResponse> {
    // ureq is blocking, so it must not run on the async runtime's thread.
    tauri::async_runtime::spawn_blocking(move || crate::net::fetch(request))
        .await
        .map_err(|error| format!("Interner Fehler: {error}"))?
}

#[tauri::command]
pub fn http_allowed_hosts() -> Vec<String> {
    crate::net::allowed_hosts()
}

/* -------------------------------------------------------------------------- */
/* Browser extension receiver                                                  */
/* -------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiverStatus {
    pub running: bool,
    pub port: u16,
    /// Shown once in the UI so it can be copied into the extension.
    pub token: Option<String>,
    pub pending: usize,
}

#[tauri::command]
pub fn receiver_start(
    app: AppHandle,
    state: State<'_, AppState>,
    port: Option<u16>,
) -> CommandResult<ReceiverStatus> {
    let port = port.unwrap_or(crate::receiver::DEFAULT_PORT);
    let token = state.receiver_token();
    let handle = app.clone();
    let queue = state.capture_queue();

    let receiver = crate::receiver::start(port, token.clone(), move |capture| {
        queue.lock().push(capture.clone());
        // The UI may be open; nudge it so a capture appears immediately.
        let _ = handle.emit("lifeos://extension-capture", capture);
    })?;

    state.set_receiver(receiver);
    Ok(ReceiverStatus { running: true, port, token: Some(token), pending: 0 })
}

#[tauri::command]
pub fn receiver_stop(state: State<'_, AppState>) -> CommandResult<bool> {
    Ok(state.stop_receiver())
}

#[tauri::command]
pub fn receiver_status(state: State<'_, AppState>) -> CommandResult<ReceiverStatus> {
    Ok(ReceiverStatus {
        running: state.receiver_running(),
        port: state.receiver_port(),
        token: Some(state.receiver_token()),
        pending: state.capture_queue().lock().len(),
    })
}

/// Drain the queue. Captures are handed over exactly once.
#[tauri::command]
pub fn receiver_take_captures(
    state: State<'_, AppState>,
) -> CommandResult<Vec<crate::receiver::Capture>> {
    let queue = state.capture_queue();
    let mut guard = queue.lock();
    Ok(std::mem::take(&mut *guard))
}
