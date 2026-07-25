//! Markdown parsing for Obsidian vaults.
//!
//! This mirrors `packages/connectors/src/connectors/obsidian/markdown.ts`.
//! The two implementations must agree: the desktop indexer produces the rows,
//! the TypeScript side parses single notes at runtime, and a disagreement
//! would show up as a document whose tags change when you open it.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WikiLink {
    pub target: String,
    pub alias: Option<String>,
    pub anchor: Option<String>,
    pub embed: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ParsedMarkdown {
    pub frontmatter: Map<String, Value>,
    pub body: String,
    pub title: String,
    pub tags: Vec<String>,
    pub links: Vec<WikiLink>,
    pub attachments: Vec<String>,
    pub excerpt: String,
    pub word_count: usize,
}

const ATTACHMENT_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "pdf", "mp3", "wav", "m4a", "ogg",
    "flac", "mp4", "webm", "mov", "mkv",
];

/// Split the YAML frontmatter block from the body.
pub fn split_frontmatter(source: &str) -> (Map<String, Value>, &str) {
    let trimmed = source.strip_prefix('\u{feff}').unwrap_or(source);
    let Some(rest) = trimmed.strip_prefix("---") else {
        return (Map::new(), trimmed);
    };
    let rest = rest.strip_prefix('\r').unwrap_or(rest);
    let Some(rest) = rest.strip_prefix('\n') else {
        return (Map::new(), trimmed);
    };

    // Find the closing fence at the start of a line.
    let mut offset = 0usize;
    for line in rest.split_inclusive('\n') {
        let clean = line.trim_end_matches(['\n', '\r']);
        if clean == "---" {
            let block = &rest[..offset];
            let body = &rest[offset + line.len()..];
            return (parse_yaml_subset(block), body);
        }
        offset += line.len();
    }
    (Map::new(), trimmed)
}

/// Minimal YAML subset: scalars, inline arrays and block arrays.
fn parse_yaml_subset(block: &str) -> Map<String, Value> {
    let mut map = Map::new();
    let mut current_key: Option<String> = None;
    let mut current_list: Vec<Value> = Vec::new();

    let flush = |map: &mut Map<String, Value>, key: &mut Option<String>, list: &mut Vec<Value>| {
        if let Some(k) = key.take() {
            if !list.is_empty() || map.get(&k).is_none() {
                map.insert(k, Value::Array(std::mem::take(list)));
            }
        }
        list.clear();
    };

    for line in block.lines() {
        if line.trim().is_empty() {
            continue;
        }

        let trimmed_start = line.trim_start();
        if let Some(item) = trimmed_start.strip_prefix("- ") {
            if current_key.is_some() {
                current_list.push(parse_scalar(item.trim()));
                continue;
            }
        }

        let Some(colon) = line.find(':') else { continue };
        let key = line[..colon].trim();
        if key.is_empty() || key.contains(' ') && key.contains('#') {
            continue;
        }
        flush(&mut map, &mut current_key, &mut current_list);

        let value = line[colon + 1..].trim();
        if value.is_empty() {
            current_key = Some(key.to_string());
        } else {
            map.insert(key.to_string(), parse_scalar(value));
        }
    }
    flush(&mut map, &mut current_key, &mut current_list);
    map
}

fn parse_scalar(value: &str) -> Value {
    let trimmed = value.trim().trim_matches(|c| c == '"' || c == '\'');
    match trimmed {
        "true" => return Value::Bool(true),
        "false" => return Value::Bool(false),
        "null" | "~" => return Value::Null,
        _ => {}
    }
    if trimmed.starts_with('[') && trimmed.ends_with(']') {
        let inner = &trimmed[1..trimmed.len() - 1];
        let items: Vec<Value> = inner
            .split(',')
            .map(|part| part.trim().trim_matches(|c| c == '"' || c == '\''))
            .filter(|part| !part.is_empty())
            .map(|part| Value::String(part.to_string()))
            .collect();
        return Value::Array(items);
    }
    if let Ok(number) = trimmed.parse::<i64>() {
        return Value::Number(number.into());
    }
    if let Ok(number) = trimmed.parse::<f64>() {
        if let Some(n) = serde_json::Number::from_f64(number) {
            return Value::Number(n);
        }
    }
    Value::String(trimmed.to_string())
}

/// Extract `[[Wikilinks]]`, `[[Note#Heading|Alias]]` and `![[embeds]]`.
pub fn extract_wikilinks(body: &str) -> Vec<WikiLink> {
    let chars: Vec<char> = body.chars().collect();
    let mut links = Vec::new();
    let mut seen = Vec::new();
    let mut i = 0usize;

    while i + 1 < chars.len() {
        if chars[i] == '[' && chars[i + 1] == '[' {
            let embed = i > 0 && chars[i - 1] == '!';
            let start = i + 2;
            let mut end = start;
            while end + 1 < chars.len() && !(chars[end] == ']' && chars[end + 1] == ']') {
                end += 1;
            }
            if end + 1 >= chars.len() {
                break;
            }
            let inner: String = chars[start..end].iter().collect();
            i = end + 2;

            let (target_part, alias) = match inner.split_once('|') {
                Some((target, alias)) => (target.to_string(), Some(alias.trim().to_string())),
                None => (inner.clone(), None),
            };
            let (target, anchor) = match target_part.split_once('#') {
                Some((target, anchor)) => (target.trim().to_string(), Some(anchor.trim().to_string())),
                None => (target_part.trim().to_string(), None),
            };
            if target.is_empty() {
                continue;
            }

            let key = format!("{embed}|{target}|{anchor:?}|{alias:?}");
            if seen.contains(&key) {
                continue;
            }
            seen.push(key);
            links.push(WikiLink { target, alias, anchor, embed });
            continue;
        }
        i += 1;
    }
    links
}

fn has_attachment_extension(path: &str) -> bool {
    path.rsplit('.')
        .next()
        .map(|ext| ATTACHMENT_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Embedded binaries, from wiki-embeds and standard markdown images.
pub fn extract_attachments(body: &str) -> Vec<String> {
    let mut attachments: Vec<String> = extract_wikilinks(body)
        .into_iter()
        .filter(|link| link.embed && has_attachment_extension(&link.target))
        .map(|link| link.target)
        .collect();

    // ![alt](path)
    let bytes: Vec<char> = body.chars().collect();
    let mut i = 0usize;
    while i + 2 < bytes.len() {
        if bytes[i] == '!' && bytes[i + 1] == '[' {
            if let Some(close) = find_char(&bytes, i + 2, ']') {
                if close + 1 < bytes.len() && bytes[close + 1] == '(' {
                    if let Some(end) = find_char(&bytes, close + 2, ')') {
                        let raw: String = bytes[close + 2..end].iter().collect();
                        let target = raw.split_whitespace().next().unwrap_or("").to_string();
                        if !target.starts_with("http") && has_attachment_extension(&target) {
                            if !attachments.contains(&target) {
                                attachments.push(target);
                            }
                        }
                        i = end + 1;
                        continue;
                    }
                }
            }
        }
        i += 1;
    }
    attachments
}

fn find_char(chars: &[char], from: usize, needle: char) -> Option<usize> {
    (from..chars.len()).find(|&i| chars[i] == needle)
}

/// Strip fenced and inline code so snippets cannot contribute tags or words.
fn strip_code(body: &str) -> String {
    let mut output = String::with_capacity(body.len());
    let mut rest = body;

    loop {
        match rest.find("```") {
            Some(start) => {
                output.push_str(&rest[..start]);
                output.push(' ');
                rest = match rest[start + 3..].find("```") {
                    Some(end) => &rest[start + 3 + end + 3..],
                    None => "",
                };
            }
            None => {
                output.push_str(rest);
                break;
            }
        }
    }

    let mut result = String::with_capacity(output.len());
    let mut inline = false;
    for ch in output.chars() {
        if ch == '`' {
            inline = !inline;
            result.push(' ');
        } else if inline {
            result.push(' ');
        } else {
            result.push(ch);
        }
    }
    result
}

/// Frontmatter tags plus inline `#tags`, sorted and de-duplicated.
pub fn extract_tags(body: &str, frontmatter: &Map<String, Value>) -> Vec<String> {
    let mut tags: Vec<String> = Vec::new();
    let mut push = |tag: &str| {
        let clean = tag.trim_start_matches('#').trim().to_string();
        if !clean.is_empty() && !tags.contains(&clean) {
            tags.push(clean);
        }
    };

    for key in ["tags", "tag"] {
        match frontmatter.get(key) {
            Some(Value::String(value)) => {
                for tag in value.split([',', ' ']) {
                    if !tag.trim().is_empty() {
                        push(tag);
                    }
                }
            }
            Some(Value::Array(values)) => {
                for value in values {
                    if let Value::String(tag) = value {
                        push(tag);
                    }
                }
            }
            _ => {}
        }
    }

    let cleaned = strip_code(body);
    let chars: Vec<char> = cleaned.chars().collect();
    for (index, ch) in chars.iter().enumerate() {
        if *ch != '#' {
            continue;
        }
        // A tag starts at the beginning or after whitespace — `issue#12` is not one.
        if index > 0 && !chars[index - 1].is_whitespace() {
            continue;
        }
        let mut end = index + 1;
        while end < chars.len()
            && (chars[end].is_alphanumeric() || chars[end] == '_' || chars[end] == '-' || chars[end] == '/')
        {
            end += 1;
        }
        if end == index + 1 {
            continue;
        }
        let tag: String = chars[index + 1..end].iter().collect();
        // A purely numeric "#123" is a reference, not a tag.
        if tag.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if !tag.chars().next().is_some_and(|c| c.is_alphanumeric()) {
            continue;
        }
        push(&tag);
    }

    tags.sort();
    tags
}

pub fn extract_title(body: &str, fallback_path: &str) -> String {
    for line in body.lines() {
        if let Some(heading) = line.strip_prefix("# ") {
            let title = heading.trim();
            if !title.is_empty() {
                return title.to_string();
            }
        }
    }
    fallback_path
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(fallback_path)
        .trim_end_matches(".md")
        .to_string()
}

pub fn build_excerpt(body: &str, max_length: usize) -> String {
    let cleaned = strip_code(body);
    let mut plain = String::with_capacity(cleaned.len());
    let mut previous_space = false;

    for line in cleaned.lines() {
        let line = line.trim_start_matches('#').trim_start_matches('>').trim();
        for ch in line.chars() {
            let ch = if matches!(ch, '*' | '_' | '`' | '[' | ']') { ' ' } else { ch };
            if ch.is_whitespace() {
                if !previous_space {
                    plain.push(' ');
                    previous_space = true;
                }
            } else {
                plain.push(ch);
                previous_space = false;
            }
        }
        if !previous_space {
            plain.push(' ');
            previous_space = true;
        }
    }

    let plain = plain.trim();
    if plain.chars().count() <= max_length {
        return plain.to_string();
    }
    let truncated: String = plain.chars().take(max_length.saturating_sub(1)).collect();
    format!("{}…", truncated.trim_end())
}

pub fn count_words(body: &str) -> usize {
    strip_code(body)
        .split(|c: char| !(c.is_alphanumeric() || c == '\'' || c == '’' || c == '-'))
        .filter(|word| !word.is_empty())
        .count()
}

pub fn parse_markdown(source: &str, path: &str) -> ParsedMarkdown {
    let (frontmatter, body) = split_frontmatter(source);
    let title = match frontmatter.get("title") {
        Some(Value::String(value)) if !value.trim().is_empty() => value.trim().to_string(),
        _ => extract_title(body, path),
    };

    ParsedMarkdown {
        tags: extract_tags(body, &frontmatter),
        links: extract_wikilinks(body),
        attachments: extract_attachments(body),
        excerpt: build_excerpt(body, 320),
        word_count: count_words(body),
        title,
        frontmatter,
        body: body.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "---\ntitle: Local-First\ntags: [architektur, second-brain]\nstatus: draft\ncount: 42\n---\n\n# Local-First-Architektur\n\nEin Text über #wissen und [[Connector-SDK|das SDK]].\nSiehe auch [[Notes/Deep#Abschnitt]] und ![[diagram.png]].\n\n```rust\nlet x = \"#nichtag\";\n```\n";

    #[test]
    fn parses_frontmatter_scalars_and_arrays() {
        let (frontmatter, body) = split_frontmatter(SAMPLE);
        assert_eq!(frontmatter.get("title").unwrap(), "Local-First");
        assert_eq!(frontmatter.get("status").unwrap(), "draft");
        assert_eq!(frontmatter.get("count").unwrap(), 42);
        assert_eq!(
            frontmatter.get("tags").unwrap(),
            &Value::Array(vec![
                Value::String("architektur".into()),
                Value::String("second-brain".into())
            ])
        );
        assert!(body.starts_with("\n# Local-First-Architektur"));
    }

    #[test]
    fn frontmatter_title_wins_over_heading() {
        let parsed = parse_markdown(SAMPLE, "LifeOS/Knowledge/x.md");
        assert_eq!(parsed.title, "Local-First");
    }

    #[test]
    fn falls_back_to_heading_then_filename() {
        let parsed = parse_markdown("# Überschrift\n\nText", "a/b/datei.md");
        assert_eq!(parsed.title, "Überschrift");
        let parsed = parse_markdown("nur text", "a/b/datei.md");
        assert_eq!(parsed.title, "datei");
    }

    #[test]
    fn extracts_wikilinks_with_alias_anchor_and_embed() {
        let links = extract_wikilinks(SAMPLE);
        assert_eq!(links.len(), 3);

        let sdk = links.iter().find(|l| l.target == "Connector-SDK").unwrap();
        assert_eq!(sdk.alias.as_deref(), Some("das SDK"));
        assert!(!sdk.embed);

        let deep = links.iter().find(|l| l.target == "Notes/Deep").unwrap();
        assert_eq!(deep.anchor.as_deref(), Some("Abschnitt"));

        let embed = links.iter().find(|l| l.target == "diagram.png").unwrap();
        assert!(embed.embed);
    }

    #[test]
    fn collects_embedded_attachments_only() {
        let attachments = extract_attachments(SAMPLE);
        assert_eq!(attachments, vec!["diagram.png".to_string()]);

        let markdown_image = extract_attachments("![alt](assets/foto.jpg) and ![x](https://a/b.png)");
        assert_eq!(markdown_image, vec!["assets/foto.jpg".to_string()]);
    }

    #[test]
    fn merges_frontmatter_and_inline_tags_ignoring_code() {
        let parsed = parse_markdown(SAMPLE, "x.md");
        assert_eq!(
            parsed.tags,
            vec![
                "architektur".to_string(),
                "second-brain".to_string(),
                "wissen".to_string()
            ]
        );
    }

    #[test]
    fn ignores_numeric_and_mid_word_hashes() {
        let tags = extract_tags("Fix #123 and issue#45 but keep #echt", &Map::new());
        assert_eq!(tags, vec!["echt".to_string()]);
    }

    #[test]
    fn excerpt_strips_markup_and_truncates() {
        let parsed = parse_markdown(SAMPLE, "x.md");
        assert!(parsed.excerpt.starts_with("Local-First-Architektur Ein Text über"));
        assert!(!parsed.excerpt.contains("```"));

        let long = "wort ".repeat(400);
        let excerpt = build_excerpt(&long, 50);
        assert!(excerpt.chars().count() <= 50);
        assert!(excerpt.ends_with('…'));
    }

    #[test]
    fn counts_words_without_code() {
        assert_eq!(count_words("eins zwei drei"), 3);
        assert_eq!(count_words("eins ```ignoriert das hier``` zwei"), 2);
    }

    #[test]
    fn handles_document_without_frontmatter() {
        let (frontmatter, body) = split_frontmatter("# Titel\n\nText");
        assert!(frontmatter.is_empty());
        assert_eq!(body, "# Titel\n\nText");
    }
}
