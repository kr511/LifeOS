//! Minimal glob matching for ignore patterns.
//!
//! Supports exactly what the ignore lists need — `*`, `?`, `**` and literal
//! segments — rather than pulling in a full glob engine. Paths are always
//! compared with `/` separators so a pattern behaves the same on Windows.

/// Match a forward-slash path against a glob pattern.
///
/// `**` matches across separators, `*` and `?` do not.
pub fn matches_glob(pattern: &str, path: &str) -> bool {
    let pattern_segments: Vec<&str> = pattern.split('/').filter(|s| !s.is_empty()).collect();
    let path_segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    match_segments(&pattern_segments, &path_segments)
}

fn match_segments(pattern: &[&str], path: &[&str]) -> bool {
    match pattern.first() {
        None => path.is_empty(),
        Some(&"**") => {
            // `**` may consume zero or more path segments.
            if pattern.len() == 1 {
                return true;
            }
            (0..=path.len()).any(|skip| match_segments(&pattern[1..], &path[skip..]))
        }
        Some(segment) => match path.first() {
            None => false,
            Some(candidate) => {
                match_segment(segment, candidate) && match_segments(&pattern[1..], &path[1..])
            }
        },
    }
}

/// Match one path segment against one pattern segment (`*` and `?` only).
fn match_segment(pattern: &str, candidate: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let candidate: Vec<char> = candidate.chars().collect();
    let (mut p, mut c) = (0usize, 0usize);
    let (mut star, mut backtrack) = (usize::MAX, 0usize);

    while c < candidate.len() {
        if p < pattern.len() && (pattern[p] == '?' || pattern[p] == candidate[c]) {
            p += 1;
            c += 1;
        } else if p < pattern.len() && pattern[p] == '*' {
            star = p;
            backtrack = c;
            p += 1;
        } else if star != usize::MAX {
            // Backtrack: let the last `*` swallow one more character.
            p = star + 1;
            backtrack += 1;
            c = backtrack;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == '*' {
        p += 1;
    }
    p == pattern.len()
}

/// True when any pattern matches — used as the ignore predicate.
pub fn is_ignored(path: &str, patterns: &[String]) -> bool {
    patterns.iter().any(|pattern| {
        matches_glob(pattern, path)
            // A bare directory pattern like `.git` should also drop everything
            // inside it, which is what users expect from an ignore list.
            || (!pattern.contains('*') && path.starts_with(&format!("{pattern}/")))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_literal_paths() {
        assert!(matches_glob("notes/todo.md", "notes/todo.md"));
        assert!(!matches_glob("notes/todo.md", "notes/other.md"));
    }

    #[test]
    fn single_star_stays_within_a_segment() {
        assert!(matches_glob("*.md", "todo.md"));
        assert!(matches_glob("notes/*.md", "notes/todo.md"));
        assert!(!matches_glob("notes/*.md", "notes/deep/todo.md"));
    }

    #[test]
    fn double_star_crosses_segments() {
        assert!(matches_glob("**/*.md", "a/b/c/todo.md"));
        assert!(matches_glob(".obsidian/**", ".obsidian/plugins/x/main.js"));
        assert!(matches_glob("**", "anything/at/all.txt"));
        assert!(matches_glob("a/**/b.md", "a/b.md"));
        assert!(matches_glob("a/**/b.md", "a/x/y/b.md"));
    }

    #[test]
    fn question_mark_matches_one_character() {
        assert!(matches_glob("note?.md", "note1.md"));
        assert!(!matches_glob("note?.md", "note12.md"));
    }

    #[test]
    fn bare_directory_pattern_ignores_contents() {
        let patterns = vec![".git".to_string()];
        assert!(is_ignored(".git/config", &patterns));
        assert!(!is_ignored("gitignore.md", &patterns));
    }

    #[test]
    fn default_vault_ignores_work() {
        let patterns = vec![
            ".obsidian/**".to_string(),
            ".trash/**".to_string(),
            ".git/**".to_string(),
        ];
        assert!(is_ignored(".obsidian/workspace.json", &patterns));
        assert!(is_ignored(".git/objects/ab/cdef", &patterns));
        assert!(!is_ignored("LifeOS/Daily/2026-01-01.md", &patterns));
    }
}
