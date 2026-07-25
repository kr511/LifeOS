//! Local receiver for the browser extension.
//!
//! A minimal HTTP listener bound to `127.0.0.1`. It exists so the extension
//! can hand captures to LifeOS without any of it going through a server.
//!
//! Because a loopback listener is reachable by every process on the machine —
//! and, via a crafted form post, by any website — it is protected on three
//! levels:
//!
//! 1. **Pairing token.** The user copies a token from LifeOS into the
//!    extension. Requests without it are rejected.
//! 2. **Origin check.** Only `chrome-extension://` and `moz-extension://`
//!    origins are accepted; a web page's origin is refused, which is what
//!    stops a drive-by POST.
//! 3. **Bound to loopback only**, never `0.0.0.0`.
//!
//! Hand-rolled rather than pulling in a web framework: one route, a few
//! hundred lines, and no dependency that could widen the surface.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

pub const DEFAULT_PORT: u16 = 41789;
const MAX_REQUEST_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub kind: String,
    pub url: String,
    #[serde(default)]
    pub title: String,
    pub visited_at: String,
    #[serde(default)]
    pub dwell_seconds: Option<u32>,
    #[serde(default)]
    pub selection: Option<String>,
}

pub struct ReceiverHandle {
    running: Arc<AtomicBool>,
    pub port: u16,
}

impl ReceiverHandle {
    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        // Unblock the accept loop with a throwaway connection.
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port));
    }
}

/// Start the listener. `on_capture` runs on the listener thread.
pub fn start<F>(port: u16, token: String, on_capture: F) -> Result<ReceiverHandle, String>
where
    F: Fn(Capture) + Send + 'static,
{
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let listener = TcpListener::bind(address)
        .map_err(|error| format!("Port {port} konnte nicht geöffnet werden: {error}"))?;

    let running = Arc::new(AtomicBool::new(true));
    let flag = running.clone();

    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if !flag.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = stream else { continue };
            if let Err(error) = handle_connection(stream, &token, &on_capture) {
                eprintln!("[lifeos] Receiver-Fehler: {error}");
            }
        }
    });

    Ok(ReceiverHandle { running, port })
}

struct ParsedRequest {
    method: String,
    path: String,
    origin: Option<String>,
    token: Option<String>,
    body: String,
}

fn handle_connection<F>(mut stream: TcpStream, token: &str, on_capture: &F) -> Result<(), String>
where
    F: Fn(Capture),
{
    let request = match read_request(&mut stream) {
        Ok(request) => request,
        Err(error) => {
            write_response(&mut stream, 400, None, &format!("{{\"error\":\"{error}\"}}"));
            return Ok(());
        }
    };

    let origin_allowed = request
        .origin
        .as_deref()
        .is_some_and(is_extension_origin);
    let cors_origin = if origin_allowed { request.origin.clone() } else { None };

    // Preflight: answer before authenticating, but only for allowed origins.
    if request.method == "OPTIONS" {
        let status = if origin_allowed { 204 } else { 403 };
        write_response(&mut stream, status, cors_origin.as_deref(), "");
        return Ok(());
    }

    if !origin_allowed {
        write_response(
            &mut stream,
            403,
            None,
            "{\"error\":\"Nur Browser-Erweiterungen dürfen senden\"}",
        );
        return Ok(());
    }

    if request.token.as_deref() != Some(token) {
        write_response(
            &mut stream,
            401,
            cors_origin.as_deref(),
            "{\"error\":\"Kopplungstoken fehlt oder ist falsch\"}",
        );
        return Ok(());
    }

    match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/api/extension/ping") => {
            write_response(&mut stream, 200, cors_origin.as_deref(), "{\"ok\":true}");
        }
        ("POST", "/api/extension/capture") => match serde_json::from_str::<Capture>(&request.body) {
            Ok(capture) => {
                on_capture(capture);
                write_response(&mut stream, 200, cors_origin.as_deref(), "{\"ok\":true}");
            }
            Err(error) => {
                write_response(
                    &mut stream,
                    400,
                    cors_origin.as_deref(),
                    &format!("{{\"error\":\"Ungültiges JSON: {error}\"}}"),
                );
            }
        },
        _ => write_response(
            &mut stream,
            404,
            cors_origin.as_deref(),
            "{\"error\":\"Unbekannter Endpunkt\"}",
        ),
    }
    Ok(())
}

fn read_request(stream: &mut TcpStream) -> Result<ParsedRequest, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);

    let mut request_line = String::new();
    reader
        .read_line(&mut request_line)
        .map_err(|error| format!("Anfrage nicht lesbar: {error}"))?;

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let path = parts.next().unwrap_or_default().to_string();
    if method.is_empty() || path.is_empty() {
        return Err("Fehlerhafte Anfragezeile".into());
    }

    let mut origin = None;
    let mut token = None;
    let mut content_length = 0usize;

    loop {
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|error| format!("Header nicht lesbar: {error}"))?;
        if read == 0 || line.trim().is_empty() {
            break;
        }
        let Some((name, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "origin" => origin = Some(value.to_string()),
            "x-lifeos-token" => token = Some(value.to_string()),
            "content-length" => content_length = value.parse().unwrap_or(0),
            _ => {}
        }
    }

    if content_length > MAX_REQUEST_BYTES {
        return Err("Anfrage zu groß".into());
    }

    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        reader
            .read_exact(&mut body)
            .map_err(|error| format!("Body nicht lesbar: {error}"))?;
    }

    Ok(ParsedRequest {
        method,
        path: path.split('?').next().unwrap_or(&path).to_string(),
        origin,
        token,
        body: String::from_utf8_lossy(&body).to_string(),
    })
}

pub fn is_extension_origin(origin: &str) -> bool {
    origin.starts_with("chrome-extension://") || origin.starts_with("moz-extension://")
}

fn write_response(stream: &mut TcpStream, status: u16, origin: Option<&str>, body: &str) {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Error",
    };

    let mut response = format!("HTTP/1.1 {status} {reason}\r\n");
    response.push_str("Content-Type: application/json; charset=utf-8\r\n");
    response.push_str("Cache-Control: no-store\r\n");
    if let Some(origin) = origin {
        response.push_str(&format!("Access-Control-Allow-Origin: {origin}\r\n"));
        response.push_str("Access-Control-Allow-Headers: content-type, x-lifeos-token\r\n");
        response.push_str("Access-Control-Allow-Methods: POST, GET, OPTIONS\r\n");
        response.push_str("Access-Control-Max-Age: 600\r\n");
    }
    response.push_str(&format!("Content-Length: {}\r\n\r\n", body.len()));
    response.push_str(body);

    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

/// Random pairing token shown once in the UI and copied into the extension.
pub fn generate_token() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    // Mixed with the process id so two instances started in the same
    // nanosecond still differ.
    let mixed = nanos ^ ((std::process::id() as u128) << 64);
    format!("{mixed:032x}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;
    use std::sync::mpsc;

    fn free_port() -> u16 {
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    }

    fn request(port: u16, raw: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn only_extension_origins_are_accepted() {
        assert!(is_extension_origin("chrome-extension://abcdef"));
        assert!(is_extension_origin("moz-extension://abcdef"));
        assert!(!is_extension_origin("https://evil.example"));
        assert!(!is_extension_origin("http://localhost:5173"));
    }

    #[test]
    fn generates_distinct_tokens() {
        assert_ne!(generate_token(), generate_token());
        assert_eq!(generate_token().len(), 32);
    }

    #[test]
    fn rejects_a_web_page_origin() {
        let port = free_port();
        let (sender, receiver) = mpsc::channel();
        let handle = start(port, "geheim".into(), move |capture| {
            sender.send(capture).ok();
        })
        .unwrap();

        let response = request(
            port,
            "POST /api/extension/capture HTTP/1.1\r\nHost: localhost\r\nOrigin: https://evil.example\r\nX-LifeOS-Token: geheim\r\nContent-Length: 2\r\n\r\n{}",
        );
        assert!(response.starts_with("HTTP/1.1 403"), "{response}");
        assert!(receiver.try_recv().is_err(), "capture must not be delivered");
        handle.stop();
    }

    #[test]
    fn rejects_a_wrong_token() {
        let port = free_port();
        let handle = start(port, "richtig".into(), |_| {}).unwrap();

        let response = request(
            port,
            "POST /api/extension/capture HTTP/1.1\r\nHost: localhost\r\nOrigin: chrome-extension://abc\r\nX-LifeOS-Token: falsch\r\nContent-Length: 2\r\n\r\n{}",
        );
        assert!(response.starts_with("HTTP/1.1 401"), "{response}");
        handle.stop();
    }

    #[test]
    fn accepts_a_paired_extension_capture() {
        let port = free_port();
        let (sender, receiver) = mpsc::channel();
        let handle = start(port, "geheim".into(), move |capture| {
            sender.send(capture).ok();
        })
        .unwrap();

        let body = r#"{"kind":"saved-to-brain","url":"https://example.org/a","title":"Beispiel","visitedAt":"2026-03-10T10:00:00.000Z"}"#;
        let response = request(
            port,
            &format!(
                "POST /api/extension/capture HTTP/1.1\r\nHost: localhost\r\nOrigin: chrome-extension://abc\r\nX-LifeOS-Token: geheim\r\nContent-Length: {}\r\n\r\n{}",
                body.len(),
                body
            ),
        );
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");

        let capture = receiver.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
        assert_eq!(capture.url, "https://example.org/a");
        assert_eq!(capture.kind, "saved-to-brain");
        handle.stop();
    }

    #[test]
    fn answers_preflight_for_extension_origins() {
        let port = free_port();
        let handle = start(port, "geheim".into(), |_| {}).unwrap();

        let response = request(
            port,
            "OPTIONS /api/extension/capture HTTP/1.1\r\nHost: localhost\r\nOrigin: chrome-extension://abc\r\n\r\n",
        );
        assert!(response.starts_with("HTTP/1.1 204"), "{response}");
        assert!(response.contains("Access-Control-Allow-Origin: chrome-extension://abc"));
        handle.stop();
    }
}
