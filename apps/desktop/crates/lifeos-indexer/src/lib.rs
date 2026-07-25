//! LifeOS filesystem indexer.
//!
//! Walks a directory the user explicitly granted and produces one
//! [`IndexedFile`] per file. Two rules are enforced here rather than in the
//! Tauri layer, so they hold for every caller:
//!
//! * nothing outside the granted root is ever read (symlinks are not followed)
//! * binary media contributes metadata only — the bytes are hashed, never
//!   parsed, never returned
//!
//! The struct field names are camelCase in JSON so they line up exactly with
//! `IndexedFileSchema` in `@lifeos/schemas`.

pub mod glob;
pub mod markdown;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

pub use markdown::WikiLink;

#[derive(Debug, thiserror::Error)]
pub enum IndexError {
    #[error("Pfad existiert nicht: {0}")]
    NotFound(String),
    #[error("Pfad ist kein Verzeichnis: {0}")]
    NotADirectory(String),
    #[error("Pfad liegt außerhalb des freigegebenen Ordners: {0}")]
    OutsideRoot(String),
    #[error("Ein-/Ausgabefehler: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Markdown,
    Pdf,
    Text,
    Office,
    Image,
    Audio,
    Video,
    Code,
    Other,
}

impl FileKind {
    pub fn from_extension(extension: &str) -> Self {
        match extension.to_ascii_lowercase().as_str() {
            "md" | "markdown" | "mdx" => Self::Markdown,
            "pdf" => Self::Pdf,
            "txt" | "text" | "rtf" | "log" | "csv" => Self::Text,
            "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "odt" | "ods" => Self::Office,
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" | "heic" => Self::Image,
            "mp3" | "wav" | "m4a" | "ogg" | "flac" | "aac" => Self::Audio,
            "mp4" | "webm" | "mov" | "mkv" | "avi" => Self::Video,
            "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "java" | "rb" | "c" | "h" | "cpp"
            | "sh" | "sql" | "json" | "yaml" | "yml" | "toml" | "html" | "css" => Self::Code,
            _ => Self::Other,
        }
    }

    /// True when the file's text can be read directly without conversion.
    pub fn is_textual(self) -> bool {
        matches!(self, Self::Markdown | Self::Text | Self::Code)
    }

    pub fn mime_type(self, extension: &str) -> Option<String> {
        Some(
            match self {
                Self::Markdown => "text/markdown",
                Self::Pdf => "application/pdf",
                Self::Text => "text/plain",
                Self::Code => "text/plain",
                Self::Image => match extension.to_ascii_lowercase().as_str() {
                    "png" => "image/png",
                    "svg" => "image/svg+xml",
                    "gif" => "image/gif",
                    "webp" => "image/webp",
                    _ => "image/jpeg",
                },
                Self::Audio => "audio/mpeg",
                Self::Video => "video/mp4",
                Self::Office => "application/octet-stream",
                Self::Other => return None,
            }
            .to_string(),
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedFile {
    /// Root-relative path with `/` separators — stable across platforms.
    pub path: String,
    pub absolute_path: String,
    pub title: String,
    pub kind: FileKind,
    pub mime_type: Option<String>,
    pub size_bytes: u64,
    pub checksum: String,
    pub modified_at: String,
    pub tags: Vec<String>,
    pub frontmatter: Map<String, Value>,
    pub excerpt: Option<String>,
    pub word_count: Option<usize>,
    pub outgoing_links: Vec<WikiLink>,
    pub attachments: Vec<String>,
    pub extracted_text_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedFile {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultIndexResult {
    pub root: String,
    pub files: Vec<IndexedFile>,
    pub skipped: Vec<SkippedFile>,
    pub scanned_at: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct IndexOptions {
    pub ignored_globs: Vec<String>,
    /// Extensions recorded as metadata only, whatever their kind suggests.
    pub metadata_only_extensions: Vec<String>,
    pub max_file_size_bytes: u64,
}

impl Default for IndexOptions {
    fn default() -> Self {
        Self {
            ignored_globs: vec![
                ".obsidian/**".into(),
                ".trash/**".into(),
                ".git/**".into(),
                "node_modules/**".into(),
            ],
            metadata_only_extensions: Vec::new(),
            max_file_size_bytes: 20 * 1024 * 1024,
        }
    }
}

/// SHA-256 of a file's bytes, streamed so a large file never lands in memory.
pub fn file_checksum(path: &Path) -> Result<String, std::io::Error> {
    use std::io::Read;
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn to_relative(root: &Path, path: &Path) -> Option<String> {
    path.strip_prefix(root)
        .ok()
        .map(|rest| rest.to_string_lossy().replace('\\', "/"))
}

fn modified_iso(metadata: &fs::Metadata) -> String {
    metadata
        .modified()
        .ok()
        .map(|time| DateTime::<Utc>::from(time).to_rfc3339())
        .unwrap_or_else(|| Utc::now().to_rfc3339())
}

/// Index every readable file below `root`.
pub fn index_directory(root: &str, options: &IndexOptions) -> Result<VaultIndexResult, IndexError> {
    let started = Instant::now();
    let root_path = PathBuf::from(root);

    if !root_path.exists() {
        return Err(IndexError::NotFound(root.to_string()));
    }
    if !root_path.is_dir() {
        return Err(IndexError::NotADirectory(root.to_string()));
    }
    // Canonicalise once so a symlink cannot escape the granted directory.
    let canonical_root = root_path.canonicalize()?;

    let mut files = Vec::new();
    let mut skipped = Vec::new();

    let walker = WalkDir::new(&canonical_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            match to_relative(&canonical_root, entry.path()) {
                Some(relative) if !relative.is_empty() => {
                    !glob::is_ignored(&relative, &options.ignored_globs)
                }
                _ => true,
            }
        });

    for entry in walker {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                skipped.push(SkippedFile {
                    path: error.path().map(|p| p.display().to_string()).unwrap_or_default(),
                    reason: "nicht lesbar".into(),
                });
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }

        let path = entry.path();
        let Some(relative) = to_relative(&canonical_root, path) else {
            skipped.push(SkippedFile {
                path: path.display().to_string(),
                reason: "außerhalb des freigegebenen Ordners".into(),
            });
            continue;
        };

        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => {
                skipped.push(SkippedFile { path: relative, reason: "Metadaten nicht lesbar".into() });
                continue;
            }
        };

        let extension = path
            .extension()
            .map(|ext| ext.to_string_lossy().to_string())
            .unwrap_or_default();
        let kind = FileKind::from_extension(&extension);

        let metadata_only = options
            .metadata_only_extensions
            .iter()
            .any(|ext| ext.eq_ignore_ascii_case(&extension))
            || matches!(kind, FileKind::Audio | FileKind::Video);

        let too_large = metadata.len() > options.max_file_size_bytes;
        if too_large && !metadata_only {
            skipped.push(SkippedFile {
                path: relative.clone(),
                reason: format!("größer als {} Bytes — nur Metadaten erfasst", options.max_file_size_bytes),
            });
        }

        let checksum = match file_checksum(path) {
            Ok(value) => value,
            Err(_) => {
                skipped.push(SkippedFile { path: relative, reason: "Prüfsumme fehlgeschlagen".into() });
                continue;
            }
        };

        let read_text = kind.is_textual() && !metadata_only && !too_large;
        let parsed = if read_text {
            fs::read_to_string(path).ok().map(|source| markdown::parse_markdown(&source, &relative))
        } else {
            None
        };

        let title = parsed.as_ref().map(|p| p.title.clone()).unwrap_or_else(|| {
            path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| relative.clone())
        });

        files.push(IndexedFile {
            absolute_path: path.display().to_string(),
            title,
            kind,
            mime_type: kind.mime_type(&extension),
            size_bytes: metadata.len(),
            checksum,
            modified_at: modified_iso(&metadata),
            tags: parsed.as_ref().map(|p| p.tags.clone()).unwrap_or_default(),
            frontmatter: parsed.as_ref().map(|p| p.frontmatter.clone()).unwrap_or_default(),
            excerpt: parsed.as_ref().map(|p| p.excerpt.clone()),
            word_count: parsed.as_ref().map(|p| p.word_count),
            outgoing_links: parsed.as_ref().map(|p| p.links.clone()).unwrap_or_default(),
            attachments: parsed.as_ref().map(|p| p.attachments.clone()).unwrap_or_default(),
            extracted_text_available: parsed.is_some(),
            path: relative,
        });
    }

    files.sort_by(|a, b| a.path.cmp(&b.path));

    Ok(VaultIndexResult {
        root: canonical_root.display().to_string(),
        files,
        skipped,
        scanned_at: Utc::now().to_rfc3339(),
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

/// Refuse any path that is not inside one of the granted roots.
pub fn ensure_within_roots(path: &str, roots: &[String]) -> Result<PathBuf, IndexError> {
    let candidate = PathBuf::from(path);
    // The file may not exist yet (we could be creating it), so canonicalise
    // the closest existing ancestor instead of the path itself.
    let mut existing = candidate.clone();
    while !existing.exists() {
        match existing.parent() {
            Some(parent) if parent != existing => existing = parent.to_path_buf(),
            _ => return Err(IndexError::NotFound(path.to_string())),
        }
    }
    let canonical_existing = existing.canonicalize()?;
    let suffix = candidate.strip_prefix(&existing).unwrap_or(Path::new(""));
    let resolved = canonical_existing.join(suffix);

    for root in roots {
        if let Ok(canonical_root) = PathBuf::from(root).canonicalize() {
            if resolved.starts_with(&canonical_root) {
                return Ok(resolved);
            }
        }
    }
    Err(IndexError::OutsideRoot(path.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn vault() -> TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();

        fs::create_dir_all(root.join("LifeOS/Daily")).unwrap();
        fs::create_dir_all(root.join("LifeOS/Knowledge")).unwrap();
        fs::create_dir_all(root.join(".obsidian/plugins")).unwrap();

        fs::write(
            root.join("LifeOS/Knowledge/Architektur.md"),
            "---\ntags: [architektur]\n---\n\n# Architektur\n\nText mit #wissen und [[Daily/2026-01-01]].\n",
        )
        .unwrap();
        fs::write(
            root.join("LifeOS/Daily/2026-01-01.md"),
            "# 2026-01-01\n\nHeute mit ![[bild.png]].\n",
        )
        .unwrap();
        fs::write(root.join("LifeOS/bild.png"), [0x89, 0x50, 0x4e, 0x47]).unwrap();
        fs::write(root.join(".obsidian/workspace.json"), "{}").unwrap();
        fs::write(root.join("video.mp4"), vec![0u8; 2048]).unwrap();

        dir
    }

    #[test]
    fn indexes_markdown_and_skips_ignored_directories() {
        let dir = vault();
        let result = index_directory(dir.path().to_str().unwrap(), &IndexOptions::default()).unwrap();

        let paths: Vec<&str> = result.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"LifeOS/Knowledge/Architektur.md"));
        assert!(paths.contains(&"LifeOS/Daily/2026-01-01.md"));
        assert!(
            !paths.iter().any(|p| p.starts_with(".obsidian")),
            "ignored directory leaked into the index: {paths:?}"
        );
    }

    #[test]
    fn parses_markdown_metadata() {
        let dir = vault();
        let result = index_directory(dir.path().to_str().unwrap(), &IndexOptions::default()).unwrap();
        let note = result
            .files
            .iter()
            .find(|f| f.path == "LifeOS/Knowledge/Architektur.md")
            .unwrap();

        assert_eq!(note.kind, FileKind::Markdown);
        assert_eq!(note.title, "Architektur");
        assert_eq!(note.tags, vec!["architektur".to_string(), "wissen".to_string()]);
        assert_eq!(note.outgoing_links.len(), 1);
        assert!(note.extracted_text_available);
        assert!(note.excerpt.as_ref().unwrap().contains("Text mit"));
    }

    #[test]
    fn binary_media_is_metadata_only() {
        let dir = vault();
        let result = index_directory(dir.path().to_str().unwrap(), &IndexOptions::default()).unwrap();

        let image = result.files.iter().find(|f| f.path == "LifeOS/bild.png").unwrap();
        assert_eq!(image.kind, FileKind::Image);
        assert!(image.excerpt.is_none());
        assert!(!image.extracted_text_available);
        assert!(!image.checksum.is_empty());

        let video = result.files.iter().find(|f| f.path == "video.mp4").unwrap();
        assert_eq!(video.kind, FileKind::Video);
        assert!(video.excerpt.is_none());
    }

    #[test]
    fn detects_embedded_attachments() {
        let dir = vault();
        let result = index_directory(dir.path().to_str().unwrap(), &IndexOptions::default()).unwrap();
        let daily = result
            .files
            .iter()
            .find(|f| f.path == "LifeOS/Daily/2026-01-01.md")
            .unwrap();
        assert_eq!(daily.attachments, vec!["bild.png".to_string()]);
    }

    #[test]
    fn checksum_changes_with_content() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        fs::write(&path, "eins").unwrap();
        let first = file_checksum(&path).unwrap();
        fs::write(&path, "zwei").unwrap();
        let second = file_checksum(&path).unwrap();
        assert_ne!(first, second);
        assert_eq!(first.len(), 64);
    }

    #[test]
    fn rejects_missing_and_non_directory_roots() {
        assert!(matches!(
            index_directory("/definitiv/nicht/vorhanden", &IndexOptions::default()),
            Err(IndexError::NotFound(_))
        ));

        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("datei.md");
        fs::write(&file, "x").unwrap();
        assert!(matches!(
            index_directory(file.to_str().unwrap(), &IndexOptions::default()),
            Err(IndexError::NotADirectory(_))
        ));
    }

    #[test]
    fn path_guard_blocks_traversal_outside_granted_roots() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap().to_string();
        fs::create_dir_all(dir.path().join("sub")).unwrap();

        let inside = dir.path().join("sub/neu.md");
        assert!(ensure_within_roots(inside.to_str().unwrap(), &[root.clone()]).is_ok());

        let outside = dir.path().join("../../etc/passwd");
        assert!(matches!(
            ensure_within_roots(outside.to_str().unwrap(), &[root]),
            Err(IndexError::OutsideRoot(_)) | Err(IndexError::NotFound(_))
        ));
    }
}
