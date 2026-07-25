//! OS keychain access.
//!
//! Credential values go to the platform credential store — Windows Credential
//! Manager, macOS Keychain, Secret Service on Linux — and nowhere else. The
//! only thing LifeOS persists itself is the *metadata* (which connector, when
//! created, a four-character hint), because the keychain APIs give no reliable
//! way to enumerate our own entries.

use keyring::Entry;
use serde::{Deserialize, Serialize};

use crate::state::AppState;

const SERVICE: &str = "LifeOS";
const METADATA_KEY: &str = "secrets:index";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretMetadata {
    #[serde(rename = "ref")]
    pub reference: String,
    pub label: String,
    pub connector_id: String,
    pub created_at: String,
    pub expires_at: Option<String>,
    /// Never the value — enough to recognise it, useless if leaked.
    pub hint: Option<String>,
}

fn entry(reference: &str) -> Result<Entry, String> {
    Entry::new(SERVICE, reference).map_err(|error| format!("Schlüsselbund nicht verfügbar: {error}"))
}

fn read_index(state: &AppState) -> Vec<SecretMetadata> {
    state
        .with_store(|store| store.get_meta(METADATA_KEY))
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<SecretMetadata>>(&raw).ok())
        .unwrap_or_default()
}

fn write_index(state: &AppState, index: &[SecretMetadata]) -> Result<(), String> {
    let json = serde_json::to_string(index).map_err(|error| error.to_string())?;
    state.with_store(|store| store.set_meta(METADATA_KEY, &json))
}

pub fn get(_state: &AppState, reference: &str) -> Result<Option<String>, String> {
    match entry(reference)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!("Schlüssel konnte nicht gelesen werden: {error}")),
    }
}

pub fn set(
    state: &AppState,
    reference: &str,
    value: &str,
    metadata: SecretMetadata,
) -> Result<(), String> {
    entry(reference)?
        .set_password(value)
        .map_err(|error| format!("Schlüssel konnte nicht gespeichert werden: {error}"))?;

    let mut index = read_index(state);
    index.retain(|item| item.reference != reference);
    index.push(SecretMetadata { reference: reference.to_string(), ..metadata });
    write_index(state, &index)
}

pub fn delete(state: &AppState, reference: &str) -> Result<bool, String> {
    let removed = match entry(reference)?.delete_credential() {
        Ok(()) => true,
        Err(keyring::Error::NoEntry) => false,
        Err(error) => return Err(format!("Schlüssel konnte nicht gelöscht werden: {error}")),
    };

    let mut index = read_index(state);
    let before = index.len();
    index.retain(|item| item.reference != reference);
    if index.len() != before {
        write_index(state, &index)?;
    }
    Ok(removed || index.len() != before)
}

pub fn list(state: &AppState) -> Result<Vec<SecretMetadata>, String> {
    Ok(read_index(state))
}

pub fn delete_for_connector(state: &AppState, connector_id: &str) -> Result<usize, String> {
    let index = read_index(state);
    let targets: Vec<String> = index
        .iter()
        .filter(|item| item.connector_id == connector_id)
        .map(|item| item.reference.clone())
        .collect();

    let mut removed = 0usize;
    for reference in &targets {
        // Keep going even if one entry is already gone — "disconnect" must
        // clear as much as it can rather than stopping at the first error.
        if delete(state, reference).unwrap_or(false) {
            removed += 1;
        }
    }
    Ok(removed)
}
