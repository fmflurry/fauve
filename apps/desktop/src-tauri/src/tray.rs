use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use fauve_supervisor::{Control, Phase, SupervisorHandle};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::host::{HostKind, HostSetup};

const RELEASE_REPO: Option<&str> = option_env!("FAUVE_RELEASE_REPO");

#[derive(Default)]
pub struct QuitConfirmed(pub AtomicBool);

pub fn status_line(kind: HostKind, phase: Phase, awaiting_setup: bool) -> &'static str {
    if kind == HostKind::External {
        return "Server: running outside the app";
    }
    if awaiting_setup {
        return "Server: waiting for setup";
    }
    match phase {
        Phase::Running => "Server: running",
        Phase::Starting => "Server: starting…",
        Phase::Restarting => "Server: restarting…",
        Phase::Paused => "Server: stopped",
        Phase::Stopped => "Server: stopped",
        Phase::Unavailable => "Server: not installed",
        Phase::Remote => "Server: on another computer",
    }
}

pub fn enabled_controls(phase: Phase) -> (bool, bool, bool) {
    match phase {
        Phase::Paused => (true, false, true),
        Phase::Running | Phase::Starting | Phase::Restarting => (false, true, true),
        _ => (false, false, false),
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let host = app.state::<Arc<HostSetup>>().inner().clone();
    let status = MenuItem::with_id(app, "status", "Server: starting…", false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open Fauve", true, None::<&str>)?;
    let start = MenuItem::with_id(app, "start", "Start server", false, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "Stop server…", false, None::<&str>)?;
    let restart = MenuItem::with_id(app, "restart", "Restart server…", false, None::<&str>)?;
    let logs = MenuItem::with_id(
        app,
        "logs",
        "Open server log",
        host.log_file.is_some(),
        None::<&str>,
    )?;
    let at_login = CheckMenuItem::with_id(
        app,
        "login",
        "Launch at login",
        true,
        app.autolaunch().is_enabled().unwrap_or(false),
        None::<&str>,
    )?;
    let version = MenuItem::with_id(
        app,
        "version",
        format!("Fauve {}", app.package_info().version),
        false,
        None::<&str>,
    )?;
    let update = MenuItem::with_id(
        app,
        "update",
        "Check for updates…",
        RELEASE_REPO.is_some(),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Fauve", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &open,
            &start,
            &stop,
            &restart,
            &logs,
            &PredefinedMenuItem::separator(app)?,
            &at_login,
            &version,
            &update,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id("fauve")
        .tooltip("Fauve")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| on_menu(app, event.id().as_ref()));
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    watch(app.clone(), host, status, start, stop, restart);
    Ok(())
}

fn watch(
    app: AppHandle,
    host: Arc<HostSetup>,
    status: MenuItem<Wry>,
    start: MenuItem<Wry>,
    stop: MenuItem<Wry>,
    restart: MenuItem<Wry>,
) {
    std::thread::spawn(move || {
        let mut last: Option<(Phase, bool)> = None;
        loop {
            let Some(supervisor) = app.try_state::<SupervisorHandle>() else {
                return;
            };
            let phase = supervisor.phase();
            if (phase == Phase::Stopped && last.is_some())
                || host.current().install_mode.as_deref() == Some("client")
            {
                return;
            }
            let awaiting_setup = host.state().needs_data_dir;
            if last != Some((phase, awaiting_setup)) {
                last = Some((phase, awaiting_setup));
                let _ = status.set_text(status_line(host.kind, phase, awaiting_setup));
                let (can_start, can_stop, can_restart) =
                    if host.controls_gateway() && !awaiting_setup {
                        enabled_controls(phase)
                    } else {
                        (false, false, false)
                    };
                let _ = start.set_enabled(can_start);
                let _ = stop.set_enabled(can_stop);
                let _ = restart.set_enabled(can_restart);
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

fn on_menu(app: &AppHandle, id: &str) {
    let awaiting_setup = app.state::<Arc<HostSetup>>().state().needs_data_dir;
    if awaiting_setup && matches!(id, "start" | "stop" | "restart") {
        return;
    }
    match id {
        "open" => show_main(app),
        "start" => {
            if let Some(supervisor) = app.try_state::<SupervisorHandle>() {
                supervisor.send(Control::Start);
            }
        }
        "stop" => confirm_then(app, "Stop the server?", "Stop anyway", |app| {
            if let Some(supervisor) = app.try_state::<SupervisorHandle>() {
                supervisor.send(Control::Stop);
            }
        }),
        "restart" => confirm_then(app, "Restart the server?", "Restart anyway", |app| {
            if let Some(supervisor) = app.try_state::<SupervisorHandle>() {
                supervisor.send(Control::Restart);
            }
        }),
        "logs" => {
            let host = app.state::<Arc<HostSetup>>();
            if let Some(log) = host.log_file.as_ref().filter(|path| path.is_file()) {
                let _ = app
                    .opener()
                    .open_path(log.to_string_lossy().to_string(), None::<&str>);
            }
        }
        "login" => {
            let launcher = app.autolaunch();
            let _ = if launcher.is_enabled().unwrap_or(false) {
                launcher.disable()
            } else {
                launcher.enable()
            };
        }
        "update" => {
            if let Some(repo) = RELEASE_REPO {
                let _ = app.opener().open_url(
                    format!("https://github.com/{repo}/releases/latest"),
                    None::<&str>,
                );
            }
        }
        "quit" => request_quit(app),
        _ => {}
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn request_quit(app: &AppHandle) {
    let host = app.state::<Arc<HostSetup>>().inner().clone();
    if !host.controls_gateway() {
        allow_quit(app);
        return;
    }
    confirm_then(app, "Quit Fauve?", "Quit anyway", allow_quit);
}

fn allow_quit(app: &AppHandle) {
    app.state::<QuitConfirmed>().0.store(true, Ordering::SeqCst);
    app.exit(0);
}

pub fn confirm_then(
    app: &AppHandle,
    title: &'static str,
    confirm: &'static str,
    action: impl FnOnce(&AppHandle) + Send + 'static,
) {
    let app = app.clone();
    std::thread::spawn(move || {
        let host = app.state::<Arc<HostSetup>>().inner().clone();
        let Some(warning) = host.stop_warning() else {
            action(&app);
            return;
        };
        let confirmed = app
            .dialog()
            .message(warning)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                confirm.to_string(),
                "Cancel".to_string(),
            ))
            .blocking_show();
        if confirmed {
            action(&app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_status_line_follows_the_phase() {
        assert_eq!(
            status_line(HostKind::Bundled, Phase::Running, false),
            "Server: running"
        );
        assert_eq!(
            status_line(HostKind::Bundled, Phase::Paused, false),
            "Server: stopped"
        );
        assert_eq!(
            status_line(HostKind::Bundled, Phase::Paused, true),
            "Server: waiting for setup"
        );
        assert_eq!(
            status_line(HostKind::External, Phase::Unavailable, false),
            "Server: running outside the app"
        );
    }

    #[test]
    fn the_controls_follow_the_phase() {
        assert_eq!(enabled_controls(Phase::Paused), (true, false, true));
        assert_eq!(enabled_controls(Phase::Running), (false, true, true));
        assert_eq!(enabled_controls(Phase::Unavailable), (false, false, false));
        assert_eq!(enabled_controls(Phase::Remote), (false, false, false));
    }
}
