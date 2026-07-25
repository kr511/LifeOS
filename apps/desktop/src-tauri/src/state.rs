//! Shared application state.
//!
//! The two things worth guarding: the SQLite connection, and the list of
//! directories the user has explicitly granted. Every filesystem command
//! checks a path against that list before touching the disk, which is what
//! keeps "LifeOS reads only what you allow" true in code rather than in prose.

use std::collections::HashMap;
use std::path::PathBuf;

use lifeos_store::Store;
use parking_lot::Mutex;
use std::sync::Arc;

use crate::receiver::{Capture, ReceiverHandle};

pub struct AppState {
    store: Mutex<Option<Store>>,
    granted_roots: Mutex<Vec<String>>,
    watchers: Mutex<HashMap<String, notify::RecommendedWatcher>>,
    data_dir: PathBuf,
    receiver: Mutex<Option<ReceiverHandle>>,
    /// Pairing token for the browser extension, generated once per install.
    receiver_token: Mutex<Option<String>>,
    /// Captures received while the UI was not listening.
    captures: Arc<Mutex<Vec<Capture>>>,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            store: Mutex::new(None),
            granted_roots: Mutex::new(Vec::new()),
            watchers: Mutex::new(HashMap::new()),
            data_dir,
            receiver: Mutex::new(None),
            receiver_token: Mutex::new(None),
            captures: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /* ---------------------------------------------------------------- */
    /* Browser extension receiver                                        */
    /* ---------------------------------------------------------------- */

    /// The pairing token, persisted so it survives a restart — otherwise the
    /// user would have to re-pair the extension on every launch.
    pub fn receiver_token(&self) -> String {
        let mut guard = self.receiver_token.lock();
        if let Some(token) = guard.as_ref() {
            return token.clone();
        }
        let stored = self
            .with_store(|store| store.get_meta("receiver:token"))
            .ok()
            .flatten();
        let token = stored.unwrap_or_else(|| {
            let fresh = crate::receiver::generate_token();
            let _ = self.with_store(|store| store.set_meta("receiver:token", &fresh));
            fresh
        });
        *guard = Some(token.clone());
        token
    }

    pub fn set_receiver(&self, handle: ReceiverHandle) {
        let mut guard = self.receiver.lock();
        if let Some(previous) = guard.take() {
            previous.stop();
        }
        *guard = Some(handle);
    }

    pub fn stop_receiver(&self) -> bool {
        match self.receiver.lock().take() {
            Some(handle) => {
                handle.stop();
                true
            }
            None => false,
        }
    }

    pub fn receiver_running(&self) -> bool {
        self.receiver.lock().is_some()
    }

    pub fn receiver_port(&self) -> u16 {
        self.receiver
            .lock()
            .as_ref()
            .map(|handle| handle.port)
            .unwrap_or(crate::receiver::DEFAULT_PORT)
    }

    pub fn capture_queue(&self) -> Arc<Mutex<Vec<Capture>>> {
        self.captures.clone()
    }

    pub fn database_path(&self) -> PathBuf {
        self.data_dir.join("lifeos.sqlite")
    }

    pub fn open_store(&self) -> Result<(), lifeos_store::StoreError> {
        let mut guard = self.store.lock();
        if guard.is_none() {
            *guard = Some(Store::open(&self.database_path())?);
        }
        Ok(())
    }

    pub fn close_store(&self) {
        *self.store.lock() = None;
    }

    /// Run an operation against the store, opening it on first use.
    pub fn with_store<T>(
        &self,
        operation: impl FnOnce(&Store) -> Result<T, lifeos_store::StoreError>,
    ) -> Result<T, String> {
        let mut guard = self.store.lock();
        if guard.is_none() {
            *guard = Some(Store::open(&self.database_path()).map_err(|e| e.to_string())?);
        }
        let store = guard.as_ref().expect("store opened above");
        operation(store).map_err(|error| error.to_string())
    }

    pub fn with_store_mut<T>(
        &self,
        operation: impl FnOnce(&mut Store) -> Result<T, lifeos_store::StoreError>,
    ) -> Result<T, String> {
        let mut guard = self.store.lock();
        if guard.is_none() {
            *guard = Some(Store::open(&self.database_path()).map_err(|e| e.to_string())?);
        }
        let store = guard.as_mut().expect("store opened above");
        operation(store).map_err(|error| error.to_string())
    }

    pub fn grant_root(&self, path: &str) {
        let mut roots = self.granted_roots.lock();
        if !roots.iter().any(|existing| existing == path) {
            roots.push(path.to_string());
        }
    }

    pub fn revoke_root(&self, path: &str) {
        self.granted_roots.lock().retain(|existing| existing != path);
    }

    pub fn granted_roots(&self) -> Vec<String> {
        self.granted_roots.lock().clone()
    }

    /// Resolve a path and refuse it unless it sits inside a granted root.
    pub fn resolve_allowed(&self, path: &str) -> Result<PathBuf, String> {
        let roots = self.granted_roots();
        if roots.is_empty() {
            return Err("Kein Ordner freigegeben. Bitte zuerst einen Ordner auswählen.".into());
        }
        lifeos_indexer::ensure_within_roots(path, &roots).map_err(|error| error.to_string())
    }

    pub fn insert_watcher(&self, root: String, watcher: notify::RecommendedWatcher) {
        self.watchers.lock().insert(root, watcher);
    }

    pub fn remove_watcher(&self, root: &str) -> bool {
        self.watchers.lock().remove(root).is_some()
    }
}
