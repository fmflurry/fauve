use crate::host::{HostKind, HostSetup};
use fauve_supervisor::{Control, SupervisorHandle};
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::Arc,
    time::{Duration, Instant},
};

fn tailscale_command(args: &[&str]) -> Command {
    let path = [
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        "/opt/homebrew/bin/tailscale",
        "/usr/local/bin/tailscale",
        "/usr/bin/tailscale",
        r"C:\Program Files\Tailscale\tailscale.exe",
    ]
    .into_iter()
    .find(|p| std::path::Path::new(p).is_file())
    .unwrap_or("tailscale");
    let mut command = Command::new(path);
    // Finder launches lack terminal variables, so Tailscale.app defaults to GUI mode.
    #[cfg(target_os = "macos")]
    command.env("TAILSCALE_BE_CLI", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.args(args);
    command
}

fn run_with_timeout(mut command: Command, timeout: Duration, max_bytes: u64) -> Option<Vec<u8>> {
    let mut child = command
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?.take(max_bytes);
    let read = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        out.read_to_end(&mut bytes).ok()?;
        Some(bytes)
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return read.join().ok().flatten(),
            Ok(Some(_)) => return None,
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(40))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn tailscale(args: &[&str], timeout: Duration) -> Option<Vec<u8>> {
    run_with_timeout(tailscale_command(args), timeout, 4 * 1024 * 1024)
}

fn directory_status() -> Option<serde_json::Value> {
    let bytes = tailscale(&["status", "--json"], Duration::from_secs(2))?;
    serde_json::from_slice(&bytes).ok()
}

fn private_origins(status: &serde_json::Value) -> Option<Vec<String>> {
    if status["BackendState"] != "Running" {
        return None;
    }
    let owner = status["Self"]["UserID"].as_u64().filter(|id| *id != 0)?;
    let suffix = status["CurrentTailnet"]["MagicDNSSuffix"]
        .as_str()
        .or_else(|| status["MagicDNSSuffix"].as_str())?
        .trim_end_matches('.');
    let label = |s: &str| {
        !s.is_empty()
            && s.len() <= 63
            && !s.starts_with('-')
            && !s.ends_with('-')
            && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    };
    if !suffix.ends_with(".ts.net") || !suffix.split('.').all(label) {
        return None;
    }
    let suffix = format!(".{suffix}");
    let mut urls = Vec::new();
    for peer in status["Peer"].as_object()?.values() {
        if peer["Online"] != true || peer["UserID"] != owner || peer["Expired"] == true {
            continue;
        }
        let name = peer["DNSName"].as_str().unwrap_or("").trim_end_matches('.');
        if name.strip_suffix(&suffix).is_some_and(label) {
            urls.push(format!("https://{name}"));
        }
    }
    urls.sort();
    urls.dedup();
    urls.truncate(12);
    Some(urls)
}

#[tauri::command]
pub async fn gateway_candidates(
    host: tauri::State<'_, Arc<HostSetup>>,
) -> Result<Option<Vec<String>>, String> {
    let state = host.state();
    if !state.wizard || !state.needs_data_dir {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(|| private_origins(&directory_status()?))
        .await
        .map_err(|_| "Could not read Tailscale status".into())
}

fn served(status: &serde_json::Value, port: u16) -> Option<String> {
    for (name, web) in status["Web"].as_object()? {
        let proxy = web["Handlers"]["/"]["Proxy"]
            .as_str()
            .unwrap_or("")
            .trim_end_matches('/');
        if [
            format!("http://127.0.0.1:{port}"),
            format!("http://localhost:{port}"),
            format!("http://[::1]:{port}"),
            port.to_string(),
        ]
        .contains(&proxy.to_string())
            && status["AllowFunnel"][name] != true
        {
            return Some(format!(
                "https://{}",
                name.strip_suffix(":443").unwrap_or(name)
            ));
        }
    }
    None
}

fn serve_status() -> Option<serde_json::Value> {
    tailscale(&["serve", "status", "--json"], Duration::from_secs(4))
        .and_then(|raw| serde_json::from_slice(&raw).ok())
}

fn detect_address(port: u16, enable: bool) -> Result<Option<String>, String> {
    let status = serve_status().ok_or("Check that Tailscale is installed and signed in.")?;
    let current = served(&status, port);
    if !enable || current.is_some() {
        return Ok(current);
    }
    if status["TCP"].get("443").is_some()
        || status["Web"]
            .as_object()
            .is_some_and(|web| web.keys().any(|name| name.ends_with(":443")))
    {
        return Err(
            "Port 443 already has a Tailscale service. Its configuration was left unchanged."
                .into(),
        );
    }
    tailscale(
        &["serve", "--bg", &port.to_string()],
        Duration::from_secs(15),
    )
    .ok_or("Tailscale Serve could not start. Check Tailscale on the host.")?;
    Ok(serve_status().as_ref().and_then(|s| served(s, port)))
}

#[tauri::command]
pub async fn phone_address(
    enable: bool,
    host: tauri::State<'_, Arc<HostSetup>>,
    supervisor: tauri::State<'_, SupervisorHandle>,
) -> Result<Option<(String, bool)>, String> {
    if matches!(host.kind, HostKind::Client | HostKind::Missing) {
        return Ok(None);
    }
    if enable && (host.kind != HostKind::Bundled || host.stop_warning().is_some()) {
        return Err("Use an idle bundled server to configure Tailscale Serve.".into());
    }
    let port = tauri::Url::parse(&host.gateway_url)
        .ok()
        .and_then(|u| u.port_or_known_default())
        .ok_or("Missing gateway address")?;
    let address = tauri::async_runtime::spawn_blocking(move || detect_address(port, enable))
        .await
        .map_err(|_| "Tailscale unavailable")??;
    let Some(address) = address else {
        return Ok(None);
    };
    let name = tauri::Url::parse(&address)
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
        .ok_or("Invalid Tailscale address")?;
    let mut setup = host.current();
    let pending = host.kind == HostKind::Bundled && setup.tailnet_host.as_ref() != Some(&name);
    if pending && enable {
        if host.stop_warning().is_some() {
            return Err("Wait for active work before restarting.".into());
        }
        setup.tailnet_host = Some(name);
        host.save(setup)?;
        supervisor.send(Control::Reconfigure(host.config()));
    }
    Ok(Some((address, pending)))
}

fn validate_certificate_port(gateway_url: &str, port: u16) -> Result<(), String> {
    if port == 0
        || tauri::Url::parse(gateway_url)
            .ok()
            .and_then(|u| u.port_or_known_default())
            == Some(port)
    {
        return Err("Choose a separate HTTPS port for this bundled server.".into());
    }
    #[cfg(unix)]
    if port < 1024 {
        return Err("Choose an HTTPS port above 1023, such as 4938.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn phone_certificate(
    cert: String,
    key: String,
    port: u16,
    host: tauri::State<'_, Arc<HostSetup>>,
    supervisor: tauri::State<'_, SupervisorHandle>,
) -> Result<(), String> {
    if host.kind != HostKind::Bundled {
        return Err("Choose a separate HTTPS port for this bundled server.".into());
    }
    validate_certificate_port(&host.gateway_url, port)?;
    if host.stop_warning().is_some() {
        return Err("Wait for active work to finish before restarting.".into());
    }
    if ![&cert, &key]
        .iter()
        .all(|p| std::path::Path::new(p).is_file())
    {
        return Err("Choose a certificate and private key file.".into());
    }
    let validate = r#"
        const fs = require('node:fs');
        require('node:tls').createSecureContext({
            cert: fs.readFileSync(process.argv[1]),
            key: fs.readFileSync(process.argv[2])
        });
    "#;
    let check = Command::new(host.config().node_bin)
        .args(["-e", validate, "--", &cert, &key])
        .output();
    if !check.is_ok_and(|c| c.status.success()) {
        return Err("The certificate and key are not a usable pair.".into());
    }
    let mut next = host.current();
    next.tls = Some([cert, key, port.to_string()]);
    host.save(next)?;
    supervisor.send(Control::Reconfigure(host.config()));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn requests_cli_mode_without_a_terminal() {
        let command = tailscale_command(&["status", "--json"]);
        assert!(command
            .get_envs()
            .any(|(key, value)| key == "TAILSCALE_BE_CLI" && value == Some("1".as_ref())));
    }

    #[test]
    fn only_online_devices_of_this_owner_on_this_tailnet() {
        let mut status = serde_json::json!({
            "BackendState":"Running", "Self":{"UserID":42},
            "CurrentTailnet":{"MagicDNSSuffix":"home.ts.net"},
            "Peer":{
                "a":{"Online":true,"UserID":42,"DNSName":"mini.home.ts.net."},
                "b":{"Online":false,"UserID":42,"DNSName":"offline.home.ts.net."},
                "c":{"Online":true,"UserID":99,"DNSName":"other.home.ts.net."},
                "d":{"Online":true,"UserID":42,"DNSName":"mini.another.ts.net."},
                "e":{"Online":true,"UserID":42,"DNSName":"bad/path.home.ts.net."},
                "f":{"Online":true,"UserID":42,"DNSName":"mini.home.ts.net"}
            }
        });
        assert_eq!(
            private_origins(&status).unwrap(),
            ["https://mini.home.ts.net"]
        );
        status["BackendState"] = "Stopped".into();
        assert_eq!(private_origins(&status), None);
        status["BackendState"] = "Running".into();
        status["Self"]["UserID"] = 0.into();
        assert_eq!(private_origins(&status), None);
    }

    #[test]
    fn detects_only_private_gateway_proxy() {
        let mut status = serde_json::json!({"Web":{"host.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:4937"}}}}});
        assert_eq!(
            served(&status, 4937).as_deref(),
            Some("https://host.ts.net")
        );
        assert_eq!(served(&status, 8000), None);
        status["AllowFunnel"] = serde_json::json!({"host.ts.net:443":true});
        assert_eq!(served(&status, 4937), None);
    }

    #[test]
    fn validates_custom_certificate_port() {
        assert!(validate_certificate_port("http://127.0.0.1:4937", 4938).is_ok());
        assert!(validate_certificate_port("http://127.0.0.1:4937", 4937).is_err());
        assert!(validate_certificate_port("http://127.0.0.1:4937", 0).is_err());
        #[cfg(unix)]
        assert!(validate_certificate_port("http://127.0.0.1:4937", 443).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn kills_a_hanging_command_after_timeout() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 5"]);
        let started = Instant::now();
        assert_eq!(
            run_with_timeout(cmd, Duration::from_millis(120), 1024),
            None
        );
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
