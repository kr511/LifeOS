//! Local SQLite store for the LifeOS desktop app.
//!
//! Records arrive as JSON from the TypeScript layer, which owns the schema.
//! This crate is responsible for durability and for the queries that need an
//! index: it projects the fields worth querying into real columns and keeps
//! the full record in `data`.
//!
//! Everything is local. There is no network code in this crate and no path by
//! which a record could leave the machine.

pub mod schema;

use rusqlite::{params_from_iter, Connection, OptionalExtension, ToSql};
use serde_json::Value;
use std::path::Path;

pub use schema::{CollectionSpec, COLLECTIONS};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("Unbekannte Collection: {0}")]
    UnknownCollection(String),
    #[error("Datensatz ohne id")]
    MissingId,
    #[error("Ungültiges JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Datenbankfehler: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("Ungültiger Sortierschlüssel: {0}")]
    InvalidSortKey(String),
}

pub struct Store {
    connection: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let connection = Connection::open(path)?;
        Self::configure(&connection)?;
        Ok(Self { connection })
    }

    pub fn open_in_memory() -> Result<Self, StoreError> {
        let connection = Connection::open_in_memory()?;
        Self::configure(&connection)?;
        Ok(Self { connection })
    }

    fn configure(connection: &Connection) -> Result<(), StoreError> {
        // WAL keeps reads from blocking the indexer's writes; FULL synchronous
        // would cost more than it buys for a single-user local database, but
        // NORMAL still survives an application crash.
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        connection.execute_batch(&schema::ddl())?;
        Ok(())
    }

    fn spec(collection: &str) -> Result<&'static CollectionSpec, StoreError> {
        schema::find(collection).ok_or_else(|| StoreError::UnknownCollection(collection.to_string()))
    }

    /// Insert or replace a record. The JSON is the source of truth; the
    /// columns are a projection of it.
    pub fn put(&self, collection: &str, json: &str) -> Result<(), StoreError> {
        let spec = Self::spec(collection)?;
        let value: Value = serde_json::from_str(json)?;
        let id = value.get("id").and_then(Value::as_str).ok_or(StoreError::MissingId)?;

        let mut columns = vec!["id".to_string()];
        let mut placeholders = vec!["?1".to_string()];
        let mut values: Vec<Box<dyn ToSql>> = vec![Box::new(id.to_string())];

        for column in schema::COMMON_COLUMNS.iter().chain(spec.columns.iter()) {
            columns.push(column.column.to_string());
            placeholders.push(format!("?{}", values.len() + 1));
            values.push(json_to_sql(value.get(column.field)));
        }

        columns.push("data".to_string());
        placeholders.push(format!("?{}", values.len() + 1));
        values.push(Box::new(json.to_string()));

        let sql = format!(
            "INSERT OR REPLACE INTO {} ({}) VALUES ({})",
            spec.table,
            columns.join(", "),
            placeholders.join(", ")
        );
        self.connection.execute(&sql, params_from_iter(values.iter().map(|v| v.as_ref())))?;

        if spec.full_text {
            self.index_full_text(spec, id, &value)?;
        }
        Ok(())
    }

    /// Batch write inside one transaction — a partial import must not commit.
    pub fn put_many(&mut self, collection: &str, rows: &[String]) -> Result<usize, StoreError> {
        // Validate the collection before opening the transaction so an unknown
        // name fails without leaving a transaction to roll back.
        Self::spec(collection)?;
        let transaction = self.connection.transaction()?;
        for row in rows {
            put_with_connection(&transaction, collection, row)?;
        }
        transaction.commit()?;
        Ok(rows.len())
    }

    fn index_full_text(
        &self,
        spec: &CollectionSpec,
        id: &str,
        value: &Value,
    ) -> Result<(), StoreError> {
        let title = first_string(value, &["title", "name", "gameName", "path"]);
        let body = [
            first_string(value, &["description", "excerpt", "notes", "snippet"]),
            value
                .get("tags")
                .and_then(Value::as_array)
                .map(|tags| {
                    tags.iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default(),
            first_string(value, &["path", "repository", "creator"]),
        ]
        .join(" ");

        self.connection.execute(
            "DELETE FROM search_fts WHERE collection = ?1 AND record_id = ?2",
            (spec.collection, id),
        )?;
        self.connection.execute(
            "INSERT INTO search_fts (collection, record_id, title, body) VALUES (?1, ?2, ?3, ?4)",
            (spec.collection, id, title, body.trim()),
        )?;
        Ok(())
    }

    pub fn get(&self, collection: &str, id: &str) -> Result<Option<String>, StoreError> {
        let spec = Self::spec(collection)?;
        let sql = format!("SELECT data FROM {} WHERE id = ?1", spec.table);
        Ok(self
            .connection
            .query_row(&sql, [id], |row| row.get::<_, String>(0))
            .optional()?)
    }

    /// List raw JSON rows, optionally ordered and paged by the database.
    pub fn list(
        &self,
        collection: &str,
        sort_key: Option<&str>,
        sort_direction: Option<&str>,
        limit: Option<i64>,
        offset: i64,
    ) -> Result<Vec<String>, StoreError> {
        let spec = Self::spec(collection)?;
        let mut sql = format!("SELECT data FROM {}", spec.table);

        if let Some(key) = sort_key {
            // Only mapped columns may be sorted on — the key comes from the
            // renderer, so it must never reach SQL unchecked.
            let column = schema::COMMON_COLUMNS
                .iter()
                .chain(spec.columns.iter())
                .find(|candidate| candidate.field == key || candidate.column == key)
                .ok_or_else(|| StoreError::InvalidSortKey(key.to_string()))?;
            let direction = match sort_direction {
                Some("desc") | Some("DESC") => "DESC",
                _ => "ASC",
            };
            sql.push_str(&format!(" ORDER BY {} {}", column.column, direction));
        }

        if let Some(limit) = limit {
            sql.push_str(&format!(" LIMIT {limit} OFFSET {offset}"));
        } else if offset > 0 {
            sql.push_str(&format!(" LIMIT -1 OFFSET {offset}"));
        }

        let mut statement = self.connection.prepare(&sql)?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn count(&self, collection: &str) -> Result<i64, StoreError> {
        let spec = Self::spec(collection)?;
        let sql = format!("SELECT COUNT(*) FROM {}", spec.table);
        Ok(self.connection.query_row(&sql, [], |row| row.get(0))?)
    }

    pub fn delete(&self, collection: &str, id: &str) -> Result<bool, StoreError> {
        let spec = Self::spec(collection)?;
        let sql = format!("DELETE FROM {} WHERE id = ?1", spec.table);
        let affected = self.connection.execute(&sql, [id])?;
        self.connection.execute(
            "DELETE FROM search_fts WHERE collection = ?1 AND record_id = ?2",
            (spec.collection, id),
        )?;
        Ok(affected > 0)
    }

    pub fn delete_many(&mut self, collection: &str, ids: &[String]) -> Result<usize, StoreError> {
        let spec = Self::spec(collection)?;
        let transaction = self.connection.transaction()?;
        let mut removed = 0usize;
        {
            let sql = format!("DELETE FROM {} WHERE id = ?1", spec.table);
            let mut statement = transaction.prepare(&sql)?;
            let mut fts = transaction
                .prepare("DELETE FROM search_fts WHERE collection = ?1 AND record_id = ?2")?;
            for id in ids {
                removed += statement.execute([id])?;
                fts.execute((spec.collection, id))?;
            }
        }
        transaction.commit()?;
        Ok(removed)
    }

    pub fn clear(&self, collection: &str) -> Result<(), StoreError> {
        let spec = Self::spec(collection)?;
        self.connection.execute(&format!("DELETE FROM {}", spec.table), [])?;
        self.connection
            .execute("DELETE FROM search_fts WHERE collection = ?1", [spec.collection])?;
        Ok(())
    }

    pub fn get_meta(&self, key: &str) -> Result<Option<String>, StoreError> {
        Ok(self
            .connection
            .query_row("SELECT value FROM app_meta WHERE key = ?1", [key], |row| {
                row.get::<_, String>(0)
            })
            .optional()?)
    }

    pub fn set_meta(&self, key: &str, value: &str) -> Result<(), StoreError> {
        self.connection.execute(
            "INSERT INTO app_meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )?;
        Ok(())
    }

    /// Full-text search across the indexed collections, ranked by BM25.
    pub fn search(&self, query: &str, limit: i64) -> Result<Vec<SearchHit>, StoreError> {
        if query.trim().is_empty() {
            return Ok(Vec::new());
        }
        let mut statement = self.connection.prepare(
            "SELECT collection, record_id, title, bm25(search_fts) AS rank
             FROM search_fts WHERE search_fts MATCH ?1
             ORDER BY rank LIMIT ?2",
        )?;
        // Quote the user's terms so FTS5 operators in the input cannot change
        // the query's meaning.
        let sanitised = query
            .split_whitespace()
            .map(|term| format!("\"{}\"", term.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" ");

        let rows = statement.query_map(rusqlite::params![sanitised, limit], |row| {
            Ok(SearchHit {
                collection: row.get(0)?,
                id: row.get(1)?,
                title: row.get(2)?,
                // BM25 returns lower-is-better; invert so callers can sort
                // descending like every other relevance score in the app.
                score: -row.get::<_, f64>(3)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    /// Remove every record produced by a connector. Used by "disconnect and
    /// delete data".
    pub fn purge_source(&self, source: &str) -> Result<usize, StoreError> {
        let mut removed = 0usize;
        for spec in COLLECTIONS {
            let has_source = spec
                .columns
                .iter()
                .any(|column| column.column == "source" || column.column == "connector_id");
            if !has_source {
                continue;
            }
            let column = if spec.columns.iter().any(|c| c.column == "source") {
                "source"
            } else {
                "connector_id"
            };
            removed += self
                .connection
                .execute(&format!("DELETE FROM {} WHERE {} = ?1", spec.table, column), [source])?;
        }
        Ok(removed)
    }

    /// Bytes on disk, shown in the Privacy Center.
    pub fn database_size_bytes(&self) -> Result<i64, StoreError> {
        let page_count: i64 = self.connection.query_row("PRAGMA page_count", [], |row| row.get(0))?;
        let page_size: i64 = self.connection.query_row("PRAGMA page_size", [], |row| row.get(0))?;
        Ok(page_count * page_size)
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub collection: String,
    pub id: String,
    pub title: String,
    pub score: f64,
}

fn put_with_connection(
    connection: &Connection,
    collection: &str,
    json: &str,
) -> Result<(), StoreError> {
    let spec = Store::spec(collection)?;
    let value: Value = serde_json::from_str(json)?;
    let id = value.get("id").and_then(Value::as_str).ok_or(StoreError::MissingId)?;

    let mut columns = vec!["id".to_string()];
    let mut placeholders = vec!["?1".to_string()];
    let mut values: Vec<Box<dyn ToSql>> = vec![Box::new(id.to_string())];

    for column in schema::COMMON_COLUMNS.iter().chain(spec.columns.iter()) {
        columns.push(column.column.to_string());
        placeholders.push(format!("?{}", values.len() + 1));
        values.push(json_to_sql(value.get(column.field)));
    }
    columns.push("data".to_string());
    placeholders.push(format!("?{}", values.len() + 1));
    values.push(Box::new(json.to_string()));

    let sql = format!(
        "INSERT OR REPLACE INTO {} ({}) VALUES ({})",
        spec.table,
        columns.join(", "),
        placeholders.join(", ")
    );
    connection.execute(&sql, params_from_iter(values.iter().map(|v| v.as_ref())))?;

    if spec.full_text {
        let title = first_string(&value, &["title", "name", "gameName", "path"]);
        let body = first_string(&value, &["description", "excerpt", "notes", "snippet"]);
        connection.execute(
            "DELETE FROM search_fts WHERE collection = ?1 AND record_id = ?2",
            (spec.collection, id),
        )?;
        connection.execute(
            "INSERT INTO search_fts (collection, record_id, title, body) VALUES (?1, ?2, ?3, ?4)",
            (spec.collection, id, title, body),
        )?;
    }
    Ok(())
}

/// Map a JSON value onto a SQL parameter. Objects and arrays are not
/// projected into columns — they stay in `data`.
fn json_to_sql(value: Option<&Value>) -> Box<dyn ToSql> {
    match value {
        None | Some(Value::Null) => Box::new(Option::<String>::None),
        Some(Value::String(text)) => Box::new(text.clone()),
        Some(Value::Bool(flag)) => Box::new(if *flag { 1i64 } else { 0i64 }),
        Some(Value::Number(number)) => {
            if let Some(integer) = number.as_i64() {
                Box::new(integer)
            } else {
                Box::new(number.as_f64().unwrap_or_default())
            }
        }
        Some(_) => Box::new(Option::<String>::None),
    }
}

fn first_string(value: &Value, keys: &[&str]) -> String {
    for key in keys {
        if let Some(Value::String(text)) = value.get(*key) {
            if !text.is_empty() {
                return text.clone();
            }
        }
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn task(id: &str, title: &str, status: &str) -> String {
        json!({
            "id": id,
            "userId": "local",
            "createdAt": "2026-01-01T10:00:00.000Z",
            "updatedAt": "2026-01-01T10:00:00.000Z",
            "source": "lifeos",
            "externalId": null,
            "title": title,
            "status": status,
            "priority": "high",
            "dueAt": "2026-01-05T17:00:00.000Z",
            "scheduledFor": null,
            "completedAt": null,
            "projectId": null,
            "privacyScope": "cloud-synced",
            "tags": ["arbeit"],
            "notes": "Details zur Aufgabe"
        })
        .to_string()
    }

    #[test]
    fn schema_covers_every_collection_without_duplicate_tables() {
        let mut tables: Vec<&str> = COLLECTIONS.iter().map(|spec| spec.table).collect();
        tables.sort_unstable();
        let count = tables.len();
        tables.dedup();
        assert_eq!(tables.len(), count, "duplicate table name in the collection specs");
        assert_eq!(COLLECTIONS.len(), 28);
    }

    #[test]
    fn ddl_applies_cleanly_and_is_idempotent() {
        let store = Store::open_in_memory().unwrap();
        // configure() already ran the DDL; running it again must be a no-op.
        store.connection.execute_batch(&schema::ddl()).unwrap();
        assert_eq!(store.count("tasks").unwrap(), 0);
    }

    #[test]
    fn round_trips_a_record() {
        let store = Store::open_in_memory().unwrap();
        store.put("tasks", &task("t1", "Vault indexieren", "todo")).unwrap();

        let loaded = store.get("tasks", "t1").unwrap().unwrap();
        let value: Value = serde_json::from_str(&loaded).unwrap();
        assert_eq!(value["title"], "Vault indexieren");
        assert_eq!(store.count("tasks").unwrap(), 1);
    }

    #[test]
    fn put_replaces_rather_than_duplicates() {
        let store = Store::open_in_memory().unwrap();
        store.put("tasks", &task("t1", "Erst", "todo")).unwrap();
        store.put("tasks", &task("t1", "Dann", "done")).unwrap();

        assert_eq!(store.count("tasks").unwrap(), 1);
        let loaded: Value = serde_json::from_str(&store.get("tasks", "t1").unwrap().unwrap()).unwrap();
        assert_eq!(loaded["title"], "Dann");
    }

    #[test]
    fn projects_fields_into_indexed_columns() {
        let store = Store::open_in_memory().unwrap();
        store.put("tasks", &task("t1", "Titel", "in-progress")).unwrap();

        let status: String = store
            .connection
            .query_row("SELECT status FROM tasks WHERE id = 't1'", [], |row| row.get(0))
            .unwrap();
        assert_eq!(status, "in-progress");

        // Arrays stay in `data` rather than being flattened into a column.
        let data: String = store
            .connection
            .query_row("SELECT data FROM tasks WHERE id = 't1'", [], |row| row.get(0))
            .unwrap();
        assert!(data.contains("arbeit"));
    }

    #[test]
    fn sorting_and_paging_happen_in_sql() {
        let store = Store::open_in_memory().unwrap();
        for (index, title) in ["c", "a", "b"].iter().enumerate() {
            let mut value: Value = serde_json::from_str(&task(&format!("t{index}"), title, "todo")).unwrap();
            value["updatedAt"] = json!(format!("2026-01-0{}T10:00:00.000Z", index + 1));
            store.put("tasks", &value.to_string()).unwrap();
        }

        let rows = store.list("tasks", Some("updatedAt"), Some("desc"), Some(2), 0).unwrap();
        assert_eq!(rows.len(), 2);
        let first: Value = serde_json::from_str(&rows[0]).unwrap();
        assert_eq!(first["updatedAt"], "2026-01-03T10:00:00.000Z");
    }

    #[test]
    fn rejects_unmapped_sort_keys() {
        let store = Store::open_in_memory().unwrap();
        let error = store.list("tasks", Some("title; DROP TABLE tasks"), None, None, 0);
        assert!(matches!(error, Err(StoreError::InvalidSortKey(_))));
    }

    #[test]
    fn rejects_unknown_collections() {
        let store = Store::open_in_memory().unwrap();
        assert!(matches!(
            store.put("nope", "{\"id\":\"x\"}"),
            Err(StoreError::UnknownCollection(_))
        ));
    }

    #[test]
    fn full_text_search_finds_records() {
        let store = Store::open_in_memory().unwrap();
        store.put("tasks", &task("t1", "Obsidian Vault indexieren", "todo")).unwrap();
        store.put("tasks", &task("t2", "Steuer sortieren", "todo")).unwrap();

        let hits = store.search("obsidian", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "t1");

        // FTS operators in user input must not change the query's meaning.
        assert!(store.search("\"OR steuer", 10).is_ok());
    }

    #[test]
    fn delete_removes_row_and_search_entry() {
        let store = Store::open_in_memory().unwrap();
        store.put("tasks", &task("t1", "Suchbar", "todo")).unwrap();
        assert!(store.delete("tasks", "t1").unwrap());
        assert_eq!(store.count("tasks").unwrap(), 0);
        assert!(store.search("Suchbar", 10).unwrap().is_empty());
    }

    #[test]
    fn purge_source_removes_only_that_connector() {
        let store = Store::open_in_memory().unwrap();
        let mut github: Value = serde_json::from_str(&task("t1", "GitHub", "todo")).unwrap();
        github["source"] = json!("github");
        store.put("tasks", &github.to_string()).unwrap();
        store.put("tasks", &task("t2", "Eigene", "todo")).unwrap();

        let removed = store.purge_source("github").unwrap();
        assert_eq!(removed, 1);
        assert_eq!(store.count("tasks").unwrap(), 1);
        assert!(store.get("tasks", "t2").unwrap().is_some());
    }

    #[test]
    fn meta_round_trips() {
        let store = Store::open_in_memory().unwrap();
        assert!(store.get_meta("settings").unwrap().is_none());
        store.set_meta("settings", "{\"theme\":\"dark\"}").unwrap();
        store.set_meta("settings", "{\"theme\":\"light\"}").unwrap();
        assert_eq!(store.get_meta("settings").unwrap().unwrap(), "{\"theme\":\"light\"}");
    }

    #[test]
    fn batch_delete_is_transactional() {
        let mut store = Store::open_in_memory().unwrap();
        for index in 0..5 {
            store.put("tasks", &task(&format!("t{index}"), "x", "todo")).unwrap();
        }
        let removed = store
            .delete_many("tasks", &["t0".to_string(), "t1".to_string(), "missing".to_string()])
            .unwrap();
        assert_eq!(removed, 2);
        assert_eq!(store.count("tasks").unwrap(), 3);
    }

    #[test]
    fn persists_across_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("lifeos.sqlite");
        {
            let store = Store::open(&path).unwrap();
            store.put("tasks", &task("t1", "Bleibt", "todo")).unwrap();
        }
        let reopened = Store::open(&path).unwrap();
        assert_eq!(reopened.count("tasks").unwrap(), 1);
        assert!(reopened.database_size_bytes().unwrap() > 0);
    }
}
