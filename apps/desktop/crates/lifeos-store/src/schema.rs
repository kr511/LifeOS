//! Collection → table mapping.
//!
//! LifeOS deliberately does **not** use one generic table for everything.
//! Each domain gets its own table with real, indexed columns for the fields
//! that are queried, plus a `data` column holding the full normalised record.
//! Generating the DDL from the same specs the writer uses means the schema
//! and the mapping cannot drift apart.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnType {
    Text,
    Integer,
    Real,
}

impl ColumnType {
    fn sql(self) -> &'static str {
        match self {
            Self::Text => "TEXT",
            Self::Integer => "INTEGER",
            Self::Real => "REAL",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ColumnSpec {
    /// SQL column name.
    pub column: &'static str,
    /// Top-level key in the JSON record.
    pub field: &'static str,
    pub kind: ColumnType,
    pub indexed: bool,
}

const fn text(column: &'static str, field: &'static str) -> ColumnSpec {
    ColumnSpec { column, field, kind: ColumnType::Text, indexed: false }
}

const fn text_idx(column: &'static str, field: &'static str) -> ColumnSpec {
    ColumnSpec { column, field, kind: ColumnType::Text, indexed: true }
}

const fn int(column: &'static str, field: &'static str) -> ColumnSpec {
    ColumnSpec { column, field, kind: ColumnType::Integer, indexed: false }
}

const fn real(column: &'static str, field: &'static str) -> ColumnSpec {
    ColumnSpec { column, field, kind: ColumnType::Real, indexed: false }
}

#[derive(Debug, Clone, Copy)]
pub struct CollectionSpec {
    /// Name used by the TypeScript store (`events`, `metrics`, …).
    pub collection: &'static str,
    pub table: &'static str,
    pub columns: &'static [ColumnSpec],
    /// Records with `source` + `externalId` get a uniqueness index on them.
    pub external_keyed: bool,
    /// Mirrored into the FTS index for fast full-text lookup.
    pub full_text: bool,
}

/// Columns every table has, independent of domain.
pub const COMMON_COLUMNS: &[ColumnSpec] = &[
    text("user_id", "userId"),
    text_idx("created_at", "createdAt"),
    text_idx("updated_at", "updatedAt"),
];

pub const COLLECTIONS: &[CollectionSpec] = &[
    CollectionSpec {
        collection: "events",
        table: "events",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("event_type", "eventType"),
            text("title", "title"),
            text_idx("occurred_at", "occurredAt"),
            int("duration_seconds", "durationSeconds"),
            text_idx("privacy_scope", "privacyScope"),
            text("related_entity", "relatedEntity"),
            text("related_entity_id", "relatedEntityId"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "metrics",
        table: "metric_samples",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("metric_type", "metricType"),
            real("value", "value"),
            text("unit", "unit"),
            text_idx("measured_at", "measuredAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: false,
    },
    CollectionSpec {
        collection: "documents",
        table: "document_index",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("path", "path"),
            text("absolute_path", "absolutePath"),
            text("title", "title"),
            text_idx("kind", "kind"),
            text("checksum", "checksum"),
            text_idx("modified_at", "modifiedAt"),
            int("size_bytes", "sizeBytes"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "tasks",
        table: "tasks",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text("title", "title"),
            text_idx("status", "status"),
            text_idx("priority", "priority"),
            text_idx("due_at", "dueAt"),
            text("scheduled_for", "scheduledFor"),
            text("completed_at", "completedAt"),
            text_idx("project_id", "projectId"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "projects",
        table: "projects",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text("name", "name"),
            text_idx("status", "status"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "habits",
        table: "habits",
        columns: &[text("name", "name"), text_idx("active", "active")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "habitEntries",
        table: "habit_entries",
        columns: &[text_idx("habit_id", "habitId"), text_idx("date", "date"), int("count", "count")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "goals",
        table: "goals",
        columns: &[
            text("title", "title"),
            text_idx("horizon", "horizon"),
            text("achieved_at", "achievedAt"),
            text_idx("project_id", "projectId"),
        ],
        external_keyed: false,
        full_text: true,
    },
    CollectionSpec {
        collection: "calendarEvents",
        table: "calendar_events",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("calendar_id", "calendarId"),
            text("title", "title"),
            text_idx("starts_at", "startsAt"),
            text("ends_at", "endsAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "emails",
        table: "email_references",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text("subject", "subject"),
            text_idx("received_at", "receivedAt"),
            text_idx("unread", "unread"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: false,
    },
    CollectionSpec {
        collection: "messages",
        table: "messages",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("channel_id", "channelId"),
            text_idx("sent_at", "sentAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: false,
    },
    CollectionSpec {
        collection: "transactions",
        table: "financial_transactions",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            int("amount_minor", "amountMinor"),
            text("currency", "currency"),
            text_idx("direction", "direction"),
            text_idx("occurred_at", "occurredAt"),
            text("category", "category"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: false,
    },
    CollectionSpec {
        collection: "media",
        table: "media_activity",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("kind", "kind"),
            text("title", "title"),
            text_idx("occurred_at", "occurredAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "games",
        table: "game_activity",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text("game_name", "gameName"),
            int("playtime_minutes_total", "playtimeMinutesTotal"),
            text_idx("last_played_at", "lastPlayedAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "development",
        table: "development_activity",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("kind", "kind"),
            text_idx("repository", "repository"),
            text("title", "title"),
            text_idx("conclusion", "conclusion"),
            text_idx("occurred_at", "occurredAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: true,
    },
    CollectionSpec {
        collection: "browser",
        table: "browser_activity",
        columns: &[
            text_idx("source", "source"),
            text("external_id", "externalId"),
            text_idx("domain", "domain"),
            text("url", "url"),
            text_idx("visited_at", "visitedAt"),
            text("privacy_scope", "privacyScope"),
        ],
        external_keyed: true,
        full_text: false,
    },
    CollectionSpec {
        collection: "memories",
        table: "memories",
        columns: &[
            text("title", "title"),
            text_idx("kind", "kind"),
            text("vault_path", "vaultPath"),
            text_idx("confirmed_by_user", "confirmedByUser"),
        ],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "summaries",
        table: "daily_summaries",
        columns: &[text_idx("date", "date"), text("headline", "headline")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "automations",
        table: "automations",
        columns: &[text("name", "name"), text_idx("enabled", "enabled"), text("last_run_at", "lastRunAt")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "connectorAccounts",
        table: "connector_accounts",
        columns: &[
            text_idx("connector_id", "connectorId"),
            text("label", "label"),
            text_idx("status", "status"),
            text("last_synced_at", "lastSyncedAt"),
        ],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "syncCursors",
        table: "sync_cursors",
        columns: &[text_idx("connector_id", "connectorId"), text_idx("entity", "entity")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "syncJobs",
        table: "sync_jobs",
        columns: &[
            text_idx("connector_id", "connectorId"),
            text_idx("status", "status"),
            text("started_at", "startedAt"),
        ],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "outbox",
        table: "outbox",
        columns: &[
            text_idx("entity", "entity"),
            text("entity_id", "entityId"),
            text_idx("status", "status"),
            text("next_attempt_at", "nextAttemptAt"),
        ],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "conflicts",
        table: "sync_conflicts",
        columns: &[
            text_idx("entity", "entity"),
            text("entity_id", "entityId"),
            text_idx("resolution", "resolution"),
        ],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "auditLogs",
        table: "audit_log",
        columns: &[
            text_idx("actor", "actor"),
            text_idx("action", "action"),
            text_idx("occurred_at", "occurredAt"),
            text("outcome", "outcome"),
        ],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "agentRuns",
        table: "agent_runs",
        columns: &[text_idx("agent_id", "agentId"), text_idx("started_at", "startedAt"), text("status", "status")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "confirmations",
        table: "pending_confirmations",
        columns: &[text_idx("actor", "actor"), text_idx("status", "status"), text("action", "action")],
        external_keyed: false,
        full_text: false,
    },
    CollectionSpec {
        collection: "rawPayloads",
        table: "raw_payloads",
        columns: &[
            text_idx("source", "source"),
            text_idx("entity", "entity"),
            text("external_id", "externalId"),
            text("hash", "hash"),
            text("fetched_at", "fetchedAt"),
        ],
        external_keyed: false,
        full_text: false,
    },
];

pub fn find(collection: &str) -> Option<&'static CollectionSpec> {
    COLLECTIONS.iter().find(|spec| spec.collection == collection)
}

/// Generate the DDL for every table and index.
pub fn ddl() -> String {
    let mut sql = String::new();

    for spec in COLLECTIONS {
        let mut columns = vec!["id TEXT PRIMARY KEY".to_string()];
        for column in COMMON_COLUMNS.iter().chain(spec.columns.iter()) {
            columns.push(format!("{} {}", column.column, column.kind.sql()));
        }
        columns.push("data TEXT NOT NULL".to_string());

        sql.push_str(&format!(
            "CREATE TABLE IF NOT EXISTS {} (\n  {}\n);\n",
            spec.table,
            columns.join(",\n  ")
        ));

        for column in COMMON_COLUMNS.iter().chain(spec.columns.iter()) {
            if column.indexed {
                sql.push_str(&format!(
                    "CREATE INDEX IF NOT EXISTS idx_{table}_{col} ON {table} ({col});\n",
                    table = spec.table,
                    col = column.column
                ));
            }
        }

        if spec.external_keyed {
            sql.push_str(&format!(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_{table}_external ON {table} (source, external_id) WHERE external_id IS NOT NULL;\n",
                table = spec.table
            ));
        }
    }

    // Key/value area for settings and sync bookkeeping.
    sql.push_str("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);\n");

    // Full-text index over the collections worth searching in SQL. The
    // TypeScript BM25 index still exists for the browser; this is the path
    // that scales on a large vault.
    sql.push_str(
        "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(\n  \
         collection UNINDEXED, record_id UNINDEXED, title, body, tokenize='unicode61 remove_diacritics 2'\n);\n",
    );

    sql
}
