mod attachment_open;
mod clipboard_file;
mod coder;
mod computer;
mod desktop_update;
mod host;
mod mail_open;
mod notch;
mod oauth_loopback;
mod phone;
mod region;
mod tray;

use std::sync::atomic::Ordering;
use std::sync::Arc;

use host::{HostKind, HostSetup, SetupState};
use serde::Serialize;
use tauri::Manager;

const KEYCHAIN_SERVICE: &str = "fauve";
const KEYCHAIN_UNAVAILABLE: &str = "The keychain is unavailable";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionDefaults {
    mode: String,
    gateway_url: String,
}

#[derive(Serialize)]
struct GatewaySupervisorStatus {
    phase: String,
}

#[tauri::command]
fn connection_defaults(host: tauri::State<'_, Arc<HostSetup>>) -> ConnectionDefaults {
    ConnectionDefaults {
        mode: if host.kind == HostKind::Client {
            "client".into()
        } else {
            env_or("FAUVE_MODE", "host")
        },
        gateway_url: env_or("FAUVE_GATEWAY_URL", "http://127.0.0.1:4937"),
    }
}

#[tauri::command]
fn gateway_supervisor_status(
    supervisor: tauri::State<'_, fauve_supervisor::SupervisorHandle>,
    host: tauri::State<'_, Arc<HostSetup>>,
) -> GatewaySupervisorStatus {
    GatewaySupervisorStatus {
        phase: if host.kind == HostKind::Client
            || host.current().install_mode.as_deref() == Some("client")
        {
            "remote".to_string()
        } else if host.kind == HostKind::External {
            "external".to_string()
        } else {
            supervisor.phase_name()
        },
    }
}

#[tauri::command]
fn host_setup_state(host: tauri::State<'_, Arc<HostSetup>>) -> SetupState {
    host.state()
}

#[tauri::command]
fn host_setup_data_dir(
    path: String,
    mode: String,
    host: tauri::State<'_, Arc<HostSetup>>,
    supervisor: tauri::State<'_, fauve_supervisor::SupervisorHandle>,
) -> Result<(), String> {
    host.choose_data_dir(&path, &mode, &supervisor)
}

#[tauri::command]
fn open_tmux(session: String, host: tauri::State<'_, Arc<HostSetup>>) -> Result<(), String> {
    if !matches!(
        host.kind,
        HostKind::Bundled | HostKind::Dev | HostKind::External
    ) || session.is_empty()
        || !session.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("Not a local session".into());
    }
    #[cfg(target_os = "macos")]
    {
        use std::{fs::OpenOptions, io::Write, os::unix::fs::OpenOptionsExt, process::Command};
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let file = std::env::temp_dir().join(format!("Fauve-{stamp}.command"));
        let launch = || -> std::io::Result<()> {
            let mut out = OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o700)
                .open(&file)?;
            writeln!(out,"#!/bin/sh\nrm -f -- \"$0\"\nexport PATH=/opt/homebrew/bin:/usr/local/bin:$PATH\nexec tmux attach-session -t '${session}'")?;
            drop(out);
            if !Command::new("/usr/bin/open").arg(&file).status()?.success() {
                std::fs::remove_file(&file)?;
                return Err(std::io::Error::other("Terminal unavailable"));
            }
            Ok(())
        };
        launch().map_err(|e| e.to_string())
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("wt.exe")
            .args(["tmux", "attach-session", "-t", &format!("${session}")])
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let target = format!("${session}");
        let candidates: &[(&str, &[&str])] = &[
            ("x-terminal-emulator", &["-e"]),
            ("gnome-terminal", &["--"]),
            ("konsole", &["-e"]),
            ("xfce4-terminal", &["-x"]),
            ("kitty", &["--"]),
            ("alacritty", &["-e"]),
            ("wezterm", &["start", "--"]),
            ("xterm", &["-e"]),
        ];
        for (bin, prefix) in candidates {
            match std::process::Command::new(bin)
                .args(*prefix)
                .args(["tmux", "attach-session", "-t", &target])
                .spawn()
            {
                Ok(_) => return Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error.to_string()),
            }
        }
        Err("No supported terminal emulator found".into())
    }
}

#[tauri::command]
fn host_setup_finish(
    mode: String,
    app: tauri::AppHandle,
    host: tauri::State<'_, Arc<HostSetup>>,
) -> Result<(), String> {
    host.finish_wizard(&mode)?;
    if mode == "client" {
        app.remove_tray_by_id("fauve");
    }
    Ok(())
}

#[tauri::command]
fn host_setup_hide(
    app: tauri::AppHandle,
    host: tauri::State<'_, Arc<HostSetup>>,
) -> Result<(), String> {
    let state = host.state();
    if state.install_mode.as_deref() != Some("server") || state.wizard {
        return Err("Gateway-only setup is not complete".into());
    }
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn host_setup_open_log(
    app: tauri::AppHandle,
    host: tauri::State<'_, Arc<HostSetup>>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let log = host
        .log_file
        .as_ref()
        .filter(|path| path.is_file())
        .ok_or_else(|| "The server log has not been created yet.".to_string())?;
    app.opener()
        .open_path(log.to_string_lossy().to_string(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn host_setup_codex_login(host: tauri::State<'_, Arc<HostSetup>>) -> Result<(), String> {
    let mut command = host.codex_login_command().ok_or("Codex CLI unavailable")?;
    tauri::async_runtime::spawn_blocking(move || command.status())
        .await
        .ok()
        .and_then(Result::ok)
        .filter(|status| status.success())
        .map(|_| ())
        .ok_or_else(|| "Codex sign-in did not finish".into())
}

#[tauri::command]
fn host_setup_start_server(
    host: tauri::State<'_, Arc<HostSetup>>,
    supervisor: tauri::State<'_, fauve_supervisor::SupervisorHandle>,
) -> Result<(), String> {
    let state = host.state();
    if host.kind != HostKind::Bundled || !state.wizard || state.needs_data_dir {
        return Err("This app cannot start the server right now.".to_string());
    }
    supervisor.send(fauve_supervisor::Control::Reconfigure(host.config()));
    supervisor.send(fauve_supervisor::Control::Start);
    Ok(())
}

#[tauri::command]
fn keychain_set(account: String, secret: String) -> Result<(), String> {
    if let Some(reason) = keychain_rejection(&account, &secret) {
        return Err(reason.to_string());
    }
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &account)
        .map_err(|_| KEYCHAIN_UNAVAILABLE.to_string())?;
    entry
        .set_password(&secret)
        .map_err(|_| KEYCHAIN_UNAVAILABLE.to_string())
}

#[tauri::command]
fn keychain_get(account: String) -> Result<String, String> {
    if let Some(reason) = account_error(&account) {
        return Err(reason.to_string());
    }
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &account)
        .map_err(|_| KEYCHAIN_UNAVAILABLE.to_string())?;
    match entry.get_password() {
        Ok(secret) => Ok(secret),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(_) => Err(KEYCHAIN_UNAVAILABLE.to_string()),
    }
}

#[tauri::command]
fn keychain_delete(account: String) -> Result<(), String> {
    if let Some(reason) = account_error(&account) {
        return Err(reason.to_string());
    }
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &account)
        .map_err(|_| KEYCHAIN_UNAVAILABLE.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(KEYCHAIN_UNAVAILABLE.to_string()),
    }
}

fn account_ok(account: &str) -> bool {
    let length = account.len();
    (1..=80).contains(&length)
        && account
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn account_error(account: &str) -> Option<&'static str> {
    if account_ok(account) {
        None
    } else {
        Some("The keychain account is invalid")
    }
}

fn keychain_rejection(account: &str, secret: &str) -> Option<&'static str> {
    if let Some(reason) = account_error(account) {
        return Some(reason);
    }
    if secret.len() > 4096 {
        return Some("The token is too long");
    }
    None
}

fn env_or(key: &str, fallback: &str) -> String {
    match std::env::var(key) {
        Ok(value) if !value.trim().is_empty() => value.trim().to_string(),
        _ => fallback.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(region::Binding::default());
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(desktop_update::Pending::default())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(oauth_loopback::LoopbackSlot::default())
        .manage(oauth_loopback::AgentLoopbackSlot::default())
        .manage(coder::CoderSlot::default())
        .manage(notch::NotchSlot::default())
        .manage(tray::QuitConfirmed::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            desktop_update::observe_wake(app.handle());
            let paths = app.path();
            let fallback = std::env::temp_dir().join("fauve");
            let mut base = fauve_supervisor::SupervisorConfig::from_env();
            let bundle = if cfg!(feature = "client-only") {
                base.fauve_mode = Some("client".into());
                base.script_path = None;
                None
            } else {
                paths.resource_dir().ok().map(|dir| dir.join("gateway"))
            };
            let (host, config) = HostSetup::resolve(
                base,
                bundle,
                paths.app_config_dir().unwrap_or_else(|_| fallback.clone()),
                paths.app_data_dir().unwrap_or_else(|_| fallback.clone()),
                paths.app_log_dir().unwrap_or(fallback),
                |url| fauve_supervisor::probe_health(url, std::time::Duration::from_millis(800)),
            );
            let kind = host.kind;
            if host.current().install_mode.as_deref() == Some("server") && !host.state().wizard {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            app.manage(fauve_supervisor::spawn_supervisor(config));
            app.manage(Arc::new(host));
            if matches!(kind, HostKind::Bundled | HostKind::Dev | HostKind::External) {
                tray::build(app.handle())?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let bundled = window.try_state::<Arc<HostSetup>>().is_some_and(|host| {
                    host.kind == HostKind::Bundled
                        && host.controls_gateway()
                        && !host.state().needs_data_dir
                });
                if bundled && window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            desktop_update::desktop_update_settings,
            desktop_update::desktop_update_check,
            desktop_update::desktop_update_restart_check,
            desktop_update::desktop_update_restart,
            coder::coder_connect,
            coder::coder_profile,
            open_tmux,
            phone::gateway_candidates,
            phone::phone_address,
            phone::phone_certificate,
            connection_defaults,
            gateway_supervisor_status,
            host_setup_state,
            host_setup_data_dir,
            host_setup_finish,
            host_setup_hide,
            host_setup_open_log,
            host_setup_start_server,
            host_setup_codex_login,
            keychain_set,
            keychain_get,
            keychain_delete,
            oauth_loopback::oauth_loopback_start,
            oauth_loopback::oauth_loopback_wait,
            oauth_loopback::oauth_loopback_capture,
            oauth_loopback::oauth_loopback_cancel,
            region::region_select,
            region::region_shortcut,
            notch::notch_show,
            notch::notch_current,
            notch::notch_hide,
            notch::notch_reply,
            notch::notch_open,
            notch::notch_layout,
            computer::computer_status,
            computer::computer_request_permission,
            computer::computer_perform,
            clipboard_file::clipboard_copy_file,
            attachment_open::attachment_open,
            mail_open::mail_open
        ])
        .build(tauri::generate_context!())
        .expect("Fauve desktop failed to start")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. } => {
                let confirmed = app.state::<tray::QuitConfirmed>().0.load(Ordering::SeqCst);
                let runs_server = app
                    .try_state::<Arc<HostSetup>>()
                    .is_some_and(|host| host.controls_gateway() && !host.state().needs_data_dir);
                if runs_server && !confirmed {
                    api.prevent_exit();
                    tray::request_quit(app);
                    return;
                }
                if let Some(coder) = app.try_state::<coder::CoderSlot>() {
                    coder.stop();
                }
                if let Some(supervisor) = app.try_state::<fauve_supervisor::SupervisorHandle>() {
                    supervisor.stop_and_join();
                }
            }
            tauri::RunEvent::Exit => {
                if let Some(coder) = app.try_state::<coder::CoderSlot>() {
                    coder.stop();
                }
                if let Some(supervisor) = app.try_state::<fauve_supervisor::SupervisorHandle>() {
                    supervisor.stop_and_join();
                }
                desktop_update::install_on_exit(app);
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => tray::show_main(app),
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::{account_ok, keychain_rejection};

    #[test]
    fn accepts_a_connection_id() {
        assert!(account_ok("01234567-89ab-4cde-8fab-0123456789ab"));
    }

    #[test]
    fn rejects_accounts_that_could_escape_the_service() {
        assert!(!account_ok(""));
        assert!(!account_ok("fauve token"));
        assert!(!account_ok("../secret"));
        assert!(!account_ok(&"a".repeat(81)));
    }

    #[test]
    fn rejects_a_token_that_is_too_long() {
        let account = "01234567-89ab-4cde-8fab-0123456789ab";
        assert_eq!(keychain_rejection(account, "ok"), None);
        assert_eq!(
            keychain_rejection(account, &"x".repeat(4097)),
            Some("The token is too long")
        );
    }
}
