use serde::Serialize;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(600);
const PER_CONNECTION: Duration = Duration::from_secs(5);
const PAGE: &str = "<!doctype html><meta charset=\"utf-8\"><title>Fauve</title><p>Back to Fauve: it finishes the sign-in. You can close this tab.</p>";

#[derive(Default)]
pub struct LoopbackSlot(Mutex<Option<TcpListener>>);

#[derive(Default)]
pub struct AgentLoopbackSlot(Mutex<Option<Arc<AtomicBool>>>);

#[derive(Debug, PartialEq, Serialize)]
pub struct LoopbackReturn {
    state: String,
    code: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub fn oauth_loopback_start(slot: tauri::State<'_, LoopbackSlot>) -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| unavailable())?;
    let port = listener.local_addr().map_err(|_| unavailable())?.port();
    *slot.0.lock().map_err(|_| unavailable())? = Some(listener);
    Ok(port)
}

#[tauri::command]
pub async fn oauth_loopback_wait(
    slot: tauri::State<'_, LoopbackSlot>,
    expected_state: String,
) -> Result<LoopbackReturn, String> {
    let listener = slot
        .0
        .lock()
        .map_err(|_| unavailable())?
        .take()
        .ok_or_else(|| "No sign-in is waiting".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        receive(&listener, &expected_state, WAIT, PER_CONNECTION)
    })
    .await
    .map_err(|_| unavailable())?
}

#[tauri::command]
pub async fn oauth_loopback_capture(
    slot: tauri::State<'_, AgentLoopbackSlot>,
    port: u16,
    expected_path: String,
    expected_state: Option<String>,
) -> Result<String, String> {
    if port < 1024 || !expected_path.starts_with('/') {
        return Err(unavailable());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    let had_previous = {
        let mut guard = slot.0.lock().map_err(|_| unavailable())?;
        if let Some(previous) = guard.replace(Arc::clone(&cancel)) {
            previous.store(true, Ordering::Relaxed);
            true
        } else {
            false
        }
    };
    let flag = Arc::clone(&cancel);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let listener = bind_with_retry(port, had_previous)?;
        capture(
            &listener,
            port,
            &expected_path,
            expected_state.as_deref(),
            &flag,
            WAIT,
            PER_CONNECTION,
        )
    })
    .await
    .map_err(|_| unavailable())?;
    if let Ok(mut guard) = slot.0.lock() {
        if guard
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &cancel))
        {
            *guard = None;
        }
    }
    result
}

#[tauri::command]
pub fn oauth_loopback_cancel(slot: tauri::State<'_, AgentLoopbackSlot>) {
    if let Ok(mut guard) = slot.0.lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

fn unavailable() -> String {
    "The sign-in listener is unavailable".to_string()
}

fn receive(
    listener: &TcpListener,
    expected_state: &str,
    wait: Duration,
    per_connection: Duration,
) -> Result<LoopbackReturn, String> {
    listener.set_nonblocking(true).map_err(|_| unavailable())?;
    let deadline = Instant::now() + wait;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(result) = answer(stream, expected_state, per_connection) {
                    return Ok(result);
                }
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("The sign-in took too long".to_string());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return Err(unavailable()),
        }
    }
}

fn answer(mut stream: TcpStream, expected_state: &str, budget: Duration) -> Option<LoopbackReturn> {
    stream.set_nonblocking(false).ok()?;
    let deadline = Instant::now() + budget;
    let mut buffer = [0u8; 8192];
    let mut read = 0;
    while read < buffer.len() {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
            break;
        }
        match stream.read(&mut buffer[read..]) {
            Ok(0) | Err(_) => break,
            Ok(count) => read += count,
        }
        if buffer[..read].windows(2).any(|pair| pair == b"\r\n") {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buffer[..read]);
    let result = parse_callback(head.lines().next().unwrap_or(""))
        .filter(|result| result.state == expected_state);
    let (status, body) = if result.is_some() {
        ("200 OK", PAGE)
    } else {
        ("404 Not Found", "")
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-security-policy: default-src 'none'\r\ncache-control: no-store\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    );
    result
}

fn parse_callback(request_line: &str) -> Option<LoopbackReturn> {
    let target = request_line.strip_prefix("GET ")?.split(' ').next()?;
    let query = target.strip_prefix("/callback?")?;
    let (mut state, mut code, mut error) = (None, None, None);
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = decode(value).filter(|value| !value.is_empty());
        match name {
            "state" => state = value,
            "code" => code = value,
            "error" => error = value,
            _ => {}
        }
    }
    if code.is_none() && error.is_none() {
        return None;
    }
    Some(LoopbackReturn {
        state: state?,
        code,
        error,
    })
}

fn decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => out.push(b' '),
            b'%' => {
                let hex = std::str::from_utf8(bytes.get(index + 1..index + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                index += 2;
            }
            byte => out.push(byte),
        }
        index += 1;
    }
    String::from_utf8(out).ok()
}

fn bind_with_retry(port: u16, had_previous: bool) -> Result<TcpListener, String> {
    let attempts = if had_previous { 10 } else { 1 };
    for attempt in 0..attempts {
        match TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => return Ok(listener),
            Err(error) if error.kind() == ErrorKind::AddrInUse && attempt + 1 < attempts => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => return Err(unavailable()),
        }
    }
    Err(unavailable())
}

fn capture(
    listener: &TcpListener,
    port: u16,
    expected_path: &str,
    expected_state: Option<&str>,
    cancelled: &AtomicBool,
    wait: Duration,
    per_connection: Duration,
) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|_| unavailable())?;
    let deadline = Instant::now() + wait;
    loop {
        if cancelled.load(Ordering::Relaxed) {
            return Err("The sign-in was cancelled".to_string());
        }
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(target) =
                    answer_capture(stream, expected_path, expected_state, per_connection)
                {
                    return Ok(format!("http://127.0.0.1:{port}{target}"));
                }
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("The sign-in took too long".to_string());
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return Err(unavailable()),
        }
    }
}

fn answer_capture(
    mut stream: TcpStream,
    expected_path: &str,
    expected_state: Option<&str>,
    budget: Duration,
) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    let deadline = Instant::now() + budget;
    let mut buffer = [0u8; 8192];
    let mut read = 0;
    while read < buffer.len() {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
            break;
        }
        match stream.read(&mut buffer[read..]) {
            Ok(0) | Err(_) => break,
            Ok(count) => read += count,
        }
        if buffer[..read].windows(2).any(|pair| pair == b"\r\n") {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buffer[..read]);
    let target = parse_capture_target(
        head.lines().next().unwrap_or(""),
        expected_path,
        expected_state,
    );
    let (status, body) = if target.is_some() {
        ("200 OK", PAGE)
    } else {
        ("404 Not Found", "")
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-security-policy: default-src 'none'\r\ncache-control: no-store\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    );
    target
}

fn parse_capture_target(
    request_line: &str,
    expected_path: &str,
    expected_state: Option<&str>,
) -> Option<String> {
    let target = request_line.strip_prefix("GET ")?.split(' ').next()?;
    let (path, query) = target.split_once('?')?;
    if path != expected_path {
        return None;
    }
    let (mut state, mut code, mut error) = (None, None, None);
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = decode(value).filter(|value| !value.is_empty());
        match name {
            "state" => state = value,
            "code" => code = value,
            "error" => error = value,
            _ => {}
        }
    }
    if code.is_none() && error.is_none() {
        return None;
    }
    if let Some(expected) = expected_state {
        if state.as_deref() != Some(expected) {
            return None;
        }
    }
    Some(target.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_code_or_an_error_from_the_callback() {
        assert_eq!(
            parse_callback("GET /callback?code=a%2Fb&state=s1 HTTP/1.1"),
            Some(LoopbackReturn {
                state: "s1".into(),
                code: Some("a/b".into()),
                error: None
            })
        );
        assert_eq!(
            parse_callback("GET /callback?error=access_denied&state=s1 HTTP/1.1")
                .and_then(|result| result.error),
            Some("access_denied".into())
        );
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(parse_callback("GET /callback?code=c HTTP/1.1"), None);
        assert_eq!(
            parse_callback("POST /callback?code=c&state=s HTTP/1.1"),
            None
        );
        assert_eq!(
            parse_callback("GET /callback?code=%zz&state=s HTTP/1.1"),
            None
        );
    }

    #[test]
    fn answers_other_requests_and_returns_the_callback() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            let _idle = TcpStream::connect(("127.0.0.1", port)).unwrap();
            for path in [
                "/favicon.ico",
                "/callback?code=forged&state=other",
                "/callback?code=c1&state=s1",
            ] {
                let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(stream, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut reply = String::new();
                stream.read_to_string(&mut reply).unwrap();
                assert!(reply.starts_with(if path.ends_with("state=s1") {
                    "HTTP/1.1 200"
                } else {
                    "HTTP/1.1 404"
                }));
            }
        });
        let started = Instant::now();
        let result = receive(
            &listener,
            "s1",
            Duration::from_secs(5),
            Duration::from_millis(300),
        )
        .unwrap();
        client.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(3));
        assert_eq!(result.code.as_deref(), Some("c1"));
        assert_eq!(result.state, "s1");
    }

    #[test]
    fn gives_up_after_the_wait() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        assert!(receive(&listener, "s", Duration::from_millis(50), PER_CONNECTION).is_err());
    }

    #[test]
    fn captures_remote_agent_callback_url_and_stops_on_cancel() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let cancel = AtomicBool::new(false);
        let client = std::thread::spawn(move || {
            for path in [
                "/favicon.ico",
                "/other?code=c1&state=s1",
                "/callback?code=ory_ac_123&scope=openid&state=s1",
            ] {
                let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(stream, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut reply = String::new();
                stream.read_to_string(&mut reply).unwrap();
                assert!(reply.starts_with(if path.starts_with("/callback?") {
                    "HTTP/1.1 200"
                } else {
                    "HTTP/1.1 404"
                }));
            }
        });
        let captured = capture(
            &listener,
            port,
            "/callback",
            None,
            &cancel,
            Duration::from_secs(5),
            Duration::from_millis(300),
        )
        .unwrap();
        client.join().unwrap();
        assert_eq!(
            captured,
            format!("http://127.0.0.1:{port}/callback?code=ory_ac_123&scope=openid&state=s1")
        );

        let listener2 = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port2 = listener2.local_addr().unwrap().port();
        let cancel2 = AtomicBool::new(true);
        assert!(capture(
            &listener2,
            port2,
            "/callback",
            None,
            &cancel2,
            Duration::from_secs(5),
            PER_CONNECTION,
        )
        .is_err());
    }
}
