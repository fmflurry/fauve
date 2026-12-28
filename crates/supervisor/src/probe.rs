use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

pub fn gateway_endpoint(url: &str) -> Option<(String, u16)> {
    let trimmed = url.trim();
    let (scheme, rest) = if let Some(rest) = trimmed.strip_prefix("https://") {
        ("https", rest)
    } else {
        let rest = trimmed.strip_prefix("http://")?;
        ("http", rest)
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return None;
    }
    if let Some(rest) = authority.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        if host.is_empty() {
            return None;
        }
        let port = if let Some(raw) = after.strip_prefix(':') {
            parse_port(raw)?
        } else if after.is_empty() {
            default_port(scheme)
        } else {
            return None;
        };
        return Some((host.to_string(), port));
    }
    let (host, raw_port) = authority.split_once(':').unwrap_or((authority, ""));
    if host.is_empty() || host.contains(':') {
        return None;
    }
    let port = if raw_port.is_empty() {
        default_port(scheme)
    } else {
        parse_port(raw_port)?
    };
    Some((host.to_string(), port))
}

pub fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "::1" | "[::1]")
}

pub fn probe_health(gateway_url: &str, timeout: Duration) -> bool {
    let Some((host, port)) = gateway_endpoint(gateway_url) else {
        return false;
    };
    let connect_host = if host == "localhost" {
        "127.0.0.1"
    } else {
        host.as_str()
    };
    let formatted = if connect_host.contains(':') {
        format!("[{connect_host}]:{port}")
    } else {
        format!("{connect_host}:{port}")
    };
    let Ok(mut addresses) = formatted.to_socket_addrs() else {
        return false;
    };
    let Some(address) = addresses.next() else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&address, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let host_header = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let request =
        format!("GET /health HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut buffer = [0_u8; 32];
    let Ok(read) = stream.read(&mut buffer) else {
        return false;
    };
    let head = &buffer[..read];
    head.starts_with(b"HTTP/1.1 200") || head.starts_with(b"HTTP/1.0 200")
}

pub fn http_get(
    gateway_url: &str,
    path: &str,
    bearer: Option<&str>,
    timeout: Duration,
) -> Option<(u16, String)> {
    let (host, port) = gateway_endpoint(gateway_url)?;
    let connect_host = if host == "localhost" {
        "127.0.0.1"
    } else {
        host.as_str()
    };
    let formatted = if connect_host.contains(':') {
        format!("[{connect_host}]:{port}")
    } else {
        format!("{connect_host}:{port}")
    };
    let address = formatted.to_socket_addrs().ok()?.next()?;
    let mut stream = TcpStream::connect_timeout(&address, timeout).ok()?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let host_header = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let authorization = match bearer {
        Some(token) if !token.is_empty() && !token.contains(['\r', '\n']) => {
            format!("Authorization: Bearer {token}\r\n")
        }
        _ => String::new(),
    };
    let request = format!(
        "GET {path} HTTP/1.0\r\nHost: {host_header}\r\nAccept: application/json\r\n{authorization}\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut raw = Vec::new();
    stream.take(256 * 1024 + 1).read_to_end(&mut raw).ok()?;
    if raw.len() > 256 * 1024 {
        return None;
    }
    let text = String::from_utf8_lossy(&raw);
    let (head, body) = text.split_once("\r\n\r\n")?;
    let status = head
        .strip_prefix("HTTP/1.")
        .and_then(|rest| rest.get(2..5))
        .and_then(|code| code.parse::<u16>().ok())?;
    Some((status, body.to_string()))
}

fn default_port(scheme: &str) -> u16 {
    if scheme == "https" {
        443
    } else {
        80
    }
}

fn parse_port(raw: &str) -> Option<u16> {
    let port = raw.parse::<u16>().ok()?;
    if port == 0 {
        None
    } else {
        Some(port)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::thread;

    fn serve(status: &'static str) -> (std::net::SocketAddr, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut incoming = [0_u8; 256];
            let _ = socket.read(&mut incoming);
            let body =
                format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            let _ = socket.write_all(body.as_bytes());
        });
        (address, handle)
    }

    use std::io::Read;

    #[test]
    fn a_200_health_response_counts_as_healthy() {
        let (address, handle) = serve("200 OK");
        let url = format!("http://{address}");
        assert!(probe_health(&url, Duration::from_secs(2)));
        handle.join().unwrap();
    }

    #[test]
    fn a_failed_health_response_is_unhealthy() {
        let (address, handle) = serve("503 Service Unavailable");
        let url = format!("http://{address}");
        assert!(!probe_health(&url, Duration::from_secs(2)));
        handle.join().unwrap();
    }

    #[test]
    fn http_get_reads_the_status_and_the_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut incoming = [0_u8; 512];
            let read = socket.read(&mut incoming).unwrap();
            let request = String::from_utf8_lossy(&incoming[..read]).to_string();
            let _ = socket.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"turns\":[]}",
            );
            request
        });
        let url = format!("http://{address}");
        let answer = http_get(
            &url,
            "/v1/host/activity",
            Some("t0k"),
            Duration::from_secs(2),
        );
        assert_eq!(answer, Some((200, "{\"turns\":[]}".to_string())));
        let request = handle.join().unwrap();
        assert!(request.starts_with("GET /v1/host/activity HTTP/1.0\r\n"));
        assert!(request.contains("Authorization: Bearer t0k\r\n"));
    }

    #[test]
    fn http_get_of_an_unreachable_gateway_is_none() {
        assert_eq!(
            http_get("http://127.0.0.1:1", "/", None, Duration::from_millis(200)),
            None
        );
    }

    #[test]
    fn an_unreachable_gateway_is_unhealthy() {
        assert!(!probe_health(
            "http://127.0.0.1:1",
            Duration::from_millis(200)
        ));
    }
}
