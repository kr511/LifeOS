//! Native HTTP for connectors the browser cannot reach.
//!
//! Several official APIs send no CORS headers — Steam's Web API and Discord's
//! bot endpoints among them. From a browser tab they are unreachable whatever
//! the credentials. The desktop app can issue the request natively.
//!
//! This is deliberately **not** a general-purpose proxy:
//!
//! * the host must be on the allow-list below
//! * only HTTPS is accepted
//! * redirects are followed only to hosts that are themselves allowed
//! * the response body is capped
//!
//! Without those limits a compromised renderer would gain an unrestricted
//! outbound HTTP client, which is a considerably worse position than the CORS
//! restriction we are working around.

use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Hosts LifeOS connectors are allowed to reach natively.
const ALLOWED_HOSTS: &[&str] = &[
    "api.steampowered.com",
    "store.steampowered.com",
    "discord.com",
    "api.telegram.org",
    "api.vercel.com",
    "api.supabase.com",
    "api.github.com",
    "gmail.googleapis.com",
    "www.googleapis.com",
    "oauth2.googleapis.com",
    "api.spotify.com",
    "accounts.spotify.com",
    "api.openai.com",
];

const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const REDIRECT_LIMIT: usize = 5;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub url: String,
    #[serde(default = "default_method")]
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default = "default_timeout")]
    pub timeout_ms: u64,
}

fn default_method() -> String {
    "GET".to_string()
}

fn default_timeout() -> u64 {
    20_000
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
    pub url: String,
}

pub fn is_allowed_host(url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    parsed
        .host_str()
        .is_some_and(|host| ALLOWED_HOSTS.iter().any(|allowed| host == *allowed))
}

pub fn allowed_hosts() -> Vec<String> {
    ALLOWED_HOSTS.iter().map(|host| host.to_string()).collect()
}

/// Perform the request. Every hop is re-checked against the allow-list.
pub fn fetch(request: HttpRequest) -> Result<HttpResponse, String> {
    if !is_allowed_host(&request.url) {
        return Err(format!(
            "Host nicht freigegeben: {}. Erlaubt sind nur die APIs der unterstützten Connectoren.",
            request.url
        ));
    }

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_millis(request.timeout_ms))
        // Redirects are handled manually so each hop can be re-validated.
        .redirects(0)
        .user_agent("LifeOS/0.1")
        .build();

    let mut url = request.url.clone();
    let mut method = request.method.to_uppercase();
    let mut body = request.body.clone();

    for _ in 0..=REDIRECT_LIMIT {
        let mut call = agent.request(&method, &url);
        for (name, value) in &request.headers {
            call = call.set(name, value);
        }

        let result = match &body {
            Some(payload) if method != "GET" && method != "HEAD" => call.send_string(payload),
            _ => call.call(),
        };

        let response = match result {
            Ok(response) => response,
            // ureq treats any non-2xx as an error but still hands us the
            // response; the connector layer needs the real status to
            // distinguish auth failures from rate limits.
            Err(ureq::Error::Status(_, response)) => response,
            Err(error) => return Err(format!("Netzwerkfehler: {error}")),
        };

        let status = response.status();
        if (300..400).contains(&status) {
            let Some(location) = response.header("location") else {
                return Err("Weiterleitung ohne Ziel".into());
            };
            let next = url::Url::parse(&url)
                .and_then(|base| base.join(location))
                .map_err(|error| format!("Ungültige Weiterleitung: {error}"))?;
            if !is_allowed_host(next.as_str()) {
                return Err("Weiterleitung auf einen nicht freigegebenen Host abgelehnt".into());
            }
            url = next.to_string();
            if status == 303 {
                method = "GET".to_string();
                body = None;
            }
            continue;
        }

        let mut headers = HashMap::new();
        for name in response.headers_names() {
            if let Some(value) = response.header(&name) {
                headers.insert(name.to_lowercase(), value.to_string());
            }
        }

        let text = read_capped(response)?;
        return Ok(HttpResponse { status, headers, body: text, url });
    }

    Err("Zu viele Weiterleitungen".into())
}

fn read_capped(response: ureq::Response) -> Result<String, String> {
    use std::io::Read;
    let mut buffer = Vec::new();
    response
        .into_reader()
        .take((MAX_BODY_BYTES + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|error| format!("Antwort nicht lesbar: {error}"))?;

    if buffer.len() > MAX_BODY_BYTES {
        return Err("Antwort überschreitet die zulässige Größe".into());
    }
    Ok(String::from_utf8_lossy(&buffer).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_allowed_https_hosts() {
        assert!(is_allowed_host("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/"));
        assert!(is_allowed_host("https://discord.com/api/v10/users/@me"));
    }

    #[test]
    fn rejects_unknown_hosts() {
        assert!(!is_allowed_host("https://evil.example/steal"));
        assert!(!is_allowed_host("https://api.steampowered.com.evil.example/x"));
    }

    #[test]
    fn rejects_plain_http_and_other_schemes() {
        assert!(!is_allowed_host("http://api.steampowered.com/x"));
        assert!(!is_allowed_host("file:///etc/passwd"));
        assert!(!is_allowed_host("nonsense"));
    }

    #[test]
    fn allow_list_is_not_empty_and_has_no_wildcards() {
        assert!(!allowed_hosts().is_empty());
        assert!(allowed_hosts().iter().all(|host| !host.contains('*')));
    }
}
