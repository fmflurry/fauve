#[cfg(feature = "client-only")]
mod client;
#[cfg(feature = "client-only")]
mod install;

use crate::host::{HostKind, HostSetup};
use semver::Version;
use serde::Deserialize;
use std::{
    fs::File,
    io::{Read, Seek, Write},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, Manager, State,
};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

fn repository() -> Option<&'static str> {
    option_env!("FAUVE_RELEASE_REPO").filter(|name| name.contains('/'))
}
const ACCESS: &str = "Could not check Fauve releases. Check your connection and try again.";
const UNAVAILABLE: &str = "No signed update for this computer in the latest release.";
const INVALID: &str = "Could not verify the desktop update. It will not be installed.";
const STORAGE: &str = "Could not store the desktop update. Check your free disk space.";
const NOT_READY: &str = "No desktop update is ready.";
const RESTART: &str = "Could not restart Fauve.";

#[cfg(target_os = "macos")]
pub fn observe_wake(app: &AppHandle) {
    use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification};
    use objc2_foundation::NSNotification;
    use tauri::Emitter;

    let app = app.clone();
    let notify = block2::RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| {
        let _ = app.emit("desktop-wake", ());
    });
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    // SAFETY: the workspace center copies the block, which owns its thread-safe
    // app handle and never dereferences the notification. Observe for app lifetime.
    unsafe {
        let _observer = center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceDidWakeNotification),
            None,
            None,
            &notify,
        );
    }
}

enum Package {
    Desktop {
        update: Box<Update>,
        file: File,
    },
    #[cfg(feature = "client-only")]
    Client {
        release: client::Release,
        file: File,
        destination: std::path::PathBuf,
    },
}

impl Package {
    fn version(&self) -> String {
        match self {
            Self::Desktop { update, .. } => update.version.clone(),
            #[cfg(feature = "client-only")]
            Self::Client { release, .. } => release.version.clone(),
        }
    }

    fn install(&mut self) -> Result<(), &'static str> {
        match self {
            Self::Desktop { update, file } => {
                let bytes = read(file).map_err(|_| STORAGE)?;
                update.install(bytes).map_err(|_| INVALID)
            }
            #[cfg(feature = "client-only")]
            Self::Client {
                release,
                file,
                destination,
            } => release.install(file, destination),
        }
    }
}

#[derive(Default)]
struct Slot {
    package: Option<Package>,
    download: Option<tokio::task::AbortHandle>,
}

#[derive(Default)]
pub struct Pending(Mutex<Slot>);

fn supported(_app: &AppHandle, host: &HostSetup) -> bool {
    if cfg!(debug_assertions) || host.kind == HostKind::Dev || host.state().wizard {
        return false;
    }
    #[cfg(feature = "client-only")]
    if host.kind == HostKind::Client {
        return client::destination(_app).is_some();
    }
    // A standalone macOS binary has no .app directory for the updater to replace.
    #[cfg(target_os = "macos")]
    if !tauri::utils::platform::current_exe()
        .is_ok_and(|exe| exe.parent().is_some_and(|p| p.ends_with("Contents/MacOS")))
    {
        return false;
    }
    repository().is_some() && artifact().is_some()
}

fn artifact() -> Option<&'static str> {
    match (bundle_type()?, std::env::consts::ARCH) {
        (BundleType::App, "aarch64") => Some("Fauve-aarch64.app.tar.gz"),
        (BundleType::App, "x86_64") => Some("Fauve-x86_64.app.tar.gz"),
        (BundleType::Msi, "x86_64") => Some(".msi"),
        (BundleType::Nsis, "x86_64") => Some(".exe"),
        _ => None,
    }
}

#[tauri::command]
pub fn desktop_update_settings(
    app: AppHandle,
    host: State<'_, Arc<HostSetup>>,
    pending: State<'_, Pending>,
    enabled: Option<bool>,
) -> Result<Option<bool>, String> {
    if !supported(&app, &host) {
        return Ok(None);
    }
    if let Some(enabled) = enabled {
        let mut slot = pending.0.lock().unwrap();
        let mut setup = host.current();
        setup.desktop_updates_disabled = !enabled;
        host.save(setup)?;
        if !enabled {
            slot.package = None;
            if let Some(task) = slot.download.take() {
                task.abort();
            }
        }
    }
    Ok(Some(!host.current().desktop_updates_disabled))
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    id: u64,
}

impl Release {
    fn newer(&self, current: &Version) -> Result<Option<Version>, &'static str> {
        let version = Version::parse(self.tag_name.strip_prefix('v').ok_or(UNAVAILABLE)?)
            .map_err(|_| UNAVAILABLE)?;
        Ok((version.pre.is_empty() && &version > current).then_some(version))
    }

    fn package(&self, suffix: &str) -> Result<(u64, u64), &'static str> {
        let package = self
            .assets
            .iter()
            .find(|asset| asset.name.starts_with("Fauve") && asset.name.ends_with(suffix))
            .ok_or(UNAVAILABLE)?;
        let signature = format!("{}.sig", package.name);
        let sig = self
            .assets
            .iter()
            .find(|asset| asset.name == signature)
            .ok_or(UNAVAILABLE)?;
        Ok((package.id, sig.id))
    }
}

// GitHub CLI handles private release access. No credential passes through the webview.
fn github(path: &str) -> Command {
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new(
        ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]
            .into_iter()
            .find(|path| std::path::Path::new(path).is_file())
            .unwrap_or("gh"),
    );
    #[cfg(not(target_os = "macos"))]
    let mut cmd = Command::new("gh");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args([
        "api",
        "--hostname",
        "github.com",
        &format!("repos/{}/releases/{path}", repository().unwrap_or_default()),
    ])
    .env("GH_PROMPT_DISABLED", "1")
    .stdin(Stdio::null())
    .stderr(Stdio::null());
    cmd
}

fn asset(id: u64) -> Command {
    let mut cmd = github(&format!("assets/{id}"));
    cmd.args(["-H", "Accept: application/octet-stream"]);
    cmd
}

// Keep large bundles off the heap until verification. The OS reclaims the
// anonymous file even when the client quits part way through a download.
fn fetch(host: &HostSetup, mut command: Command, seconds: u64) -> Result<File, &'static str> {
    let output = tempfile::tempfile().map_err(|_| STORAGE)?;
    let mut child = command
        .stdout(output.try_clone().map_err(|_| STORAGE)?)
        .spawn()
        .map_err(|_| ACCESS)?;
    let deadline = Instant::now() + Duration::from_secs(seconds);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success().then_some(output).ok_or(ACCESS),
            Ok(None) if Instant::now() < deadline && !host.current().desktop_updates_disabled => {
                std::thread::sleep(Duration::from_millis(250));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(ACCESS);
            }
        }
    }
}

fn read(file: &mut File) -> std::io::Result<Vec<u8>> {
    file.rewind()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn metadata(host: &HostSetup, command: Command) -> Result<Vec<u8>, &'static str> {
    read(&mut fetch(host, command, 30)?).map_err(|_| STORAGE)
}

fn legacy_download(app: &AppHandle, host: &HostSetup) -> Result<Option<Package>, &'static str> {
    let release: Release =
        serde_json::from_slice(&metadata(host, github("latest"))?).map_err(|_| ACCESS)?;
    let Some(version) = release.newer(&app.package_info().version)? else {
        return Ok(None);
    };
    let (id, sig) = release.package(artifact().ok_or(UNAVAILABLE)?)?;
    let signature = String::from_utf8(metadata(host, asset(sig))?).map_err(|_| INVALID)?;
    let updater = app
        .updater_builder()
        .restart_after_install(false)
        .build()
        .map_err(|_| INVALID)?;
    let update = updater
        .restore_update(serde_json::json!({
            "version": version.to_string(),
            "url": format!("https://api.github.com/repos/{}/releases/assets/{id}",repository().ok_or(INVALID)?),
            "signature": signature.trim()
        }))
        .map_err(|_| INVALID)?
        .ok_or(INVALID)?;
    if host.current().desktop_updates_disabled {
        return Ok(None);
    }
    let mut file = fetch(host, asset(id), 900)?;
    update
        .verify(&read(&mut file).map_err(|_| STORAGE)?)
        .map_err(|_| INVALID)?;
    Ok(Some(Package::Desktop {
        update: Box::new(update),
        file,
    }))
}

fn valid_asset(url: &str, version: &str, suffix: &str) -> bool {
    repository().is_some_and(|repo| valid_release_asset(repo, url, version, suffix))
}

fn valid_release_asset(repo: &str, url: &str, version: &str, suffix: &str) -> bool {
    let prefix = format!("https://github.com/{repo}/releases/download/v{version}/");
    url.strip_prefix(&prefix).is_some_and(|name| {
        name.starts_with("Fauve") && name.ends_with(suffix) && !name.contains(['/', '?', '#'])
    })
}

async fn download(app: AppHandle) -> Result<Option<Package>, &'static str> {
    #[cfg(feature = "client-only")]
    if app.state::<Arc<HostSetup>>().kind == HostKind::Client {
        return client::download(app).await;
    }
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .version_comparator(|current, release| {
            release.version.pre.is_empty() && release.version > current
        })
        .restart_after_install(false)
        .build()
        .map_err(|_| INVALID)?;
    let mut update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return Ok(None),
        // Private or pre-manifest release. Keep the existing authenticated path during rollout.
        Err(Error::ReleaseNotFound) => {
            return tauri::async_runtime::spawn_blocking(move || {
                legacy_download(&app, &app.state::<Arc<HostSetup>>())
            })
            .await
            .map_err(|_| ACCESS)?;
        }
        Err(Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => return Err(UNAVAILABLE),
        Err(_) => return Err(ACCESS),
    };
    if !valid_asset(
        update.download_url.as_str(),
        &update.version,
        artifact().ok_or(UNAVAILABLE)?,
    ) {
        return Err(INVALID);
    }
    update.timeout = Some(Duration::from_secs(900));
    // Tauri verifies the signature and its version both here and again at install.
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|err| match err {
            Error::Network(_) | Error::Reqwest(_) => ACCESS,
            _ => INVALID,
        })?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = tempfile::tempfile().map_err(|_| STORAGE)?;
        file.write_all(&bytes).map_err(|_| STORAGE)?;
        Ok(Some(Package::Desktop {
            update: Box::new(update),
            file,
        }))
    })
    .await
    .map_err(|_| STORAGE)?
}

#[tauri::command]
pub async fn desktop_update_check(app: AppHandle) -> Result<Option<String>, &'static str> {
    let host = app.state::<Arc<HostSetup>>();
    let pending = app.state::<Pending>();
    let task = {
        let mut slot = pending.0.lock().unwrap();
        if !supported(&app, &host) || host.current().desktop_updates_disabled {
            return Ok(None);
        }
        if let Some(package) = &slot.package {
            return Ok(Some(package.version()));
        }
        if slot.download.is_some() {
            return Err("Already checking for updates.");
        }
        let task = tauri::async_runtime::spawn(download(app.clone()));
        slot.download = Some(task.inner().abort_handle());
        task
    };
    let task_id = task.inner().id();
    let result = task.await;
    let mut slot = pending.0.lock().unwrap();
    // An opt-out invalidates even a completed download, including after a quick re-enable.
    if slot.download.as_ref().map(|handle| handle.id()) != Some(task_id) {
        return Ok(None);
    }
    slot.download = None;
    slot.package = result.map_err(|_| ACCESS)??;
    Ok(slot.package.as_ref().map(Package::version))
}

fn restart_refusal(app: &AppHandle) -> Option<String> {
    let host = app.state::<Arc<HostSetup>>();
    if host.controls_gateway() {
        if let Some(warning) = host.stop_warning() {
            return Some(format!("{warning} Try restarting later."));
        }
    }
    let staged = app.state::<Pending>().0.lock().unwrap().package.is_some();
    (!staged).then(|| NOT_READY.to_string())
}

// The webview asks before it plays the light that ends in a restart.
#[tauri::command]
pub async fn desktop_update_restart_check(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || restart_refusal(&app).map_or(Ok(()), Err))
        .await
        .map_err(|_| RESTART.to_string())?
}

#[tauri::command]
pub async fn desktop_update_restart(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Asked again: a golem may have started to work while the light crossed the app.
        if let Some(refusal) = restart_refusal(&app) {
            return Err(refusal);
        }
        let pending = app.state::<Pending>();
        let mut slot = pending.0.lock().unwrap();
        let package = slot.package.as_mut().ok_or(NOT_READY)?;
        match package {
            Package::Desktop { update, .. } => {
                **update = (**update).clone().restart_after_install(true);
            }
            #[cfg(feature = "client-only")]
            Package::Client { .. } => {
                // A failed swap must leave the window open with a retry. The
                // relaunch uses Tauri's cached original executable path.
                package.install()?;
                slot.package = None;
            }
        }
        // Tauri restarts cannot be cancelled in ExitRequested. Check activity first.
        app.state::<crate::tray::QuitConfirmed>()
            .0
            .store(true, std::sync::atomic::Ordering::SeqCst);
        drop(slot);
        // Stopping the gateway and installing block the main thread for seconds. The windows
        // leave first, with a moment for the system to take them away, so none stays frozen.
        for window in app.webview_windows().values() {
            let _ = window.hide();
        }
        std::thread::sleep(Duration::from_millis(120));
        app.request_restart();
        Ok(())
    })
    .await
    .map_err(|_| RESTART.to_string())?
}

// Only a real exit reaches here. Hiding the window or declining Quit keeps the session intact.
pub fn install_on_exit(app: &AppHandle) {
    let Some(mut package) = app.state::<Pending>().0.lock().unwrap().package.take() else {
        return;
    };
    if app
        .state::<Arc<HostSetup>>()
        .current()
        .desktop_updates_disabled
    {
        return;
    }
    if let Err(error) = package.install() {
        eprintln!("Desktop update failed: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_accepts_the_matching_release_and_platform() {
        let valid_asset = |url: &str, version: &str, suffix: &str| {
            valid_release_asset("examples/fauve", url, version, suffix)
        };
        let url =
            "https://github.com/examples/fauve/releases/download/v1.2.3/Fauve-aarch64.app.tar.gz";
        let suffix = "Fauve-aarch64.app.tar.gz";
        assert!(valid_asset(url, "1.2.3", suffix));
        assert!(!valid_asset(url, "1.2.4", suffix));
        assert!(!valid_asset(url, "1.2.3", "Fauve-x86_64.app.tar.gz"));
        assert!(!valid_asset(
            &url.replace("github.com", "example.org"),
            "1.2.3",
            suffix
        ));
        assert!(!valid_asset(
            &url.replace("https:", "http:"),
            "1.2.3",
            suffix
        ));
    }

    #[test]
    fn only_a_newer_stable_tag_is_eligible() {
        let current = Version::new(0, 9, 0);
        for (tag, newer) in [
            ("v0.10.0", true),
            ("v0.9.0", false),
            ("v0.8.1", false),
            ("v0.11.0-rc.1", false),
        ] {
            let release = Release {
                tag_name: tag.into(),
                assets: vec![],
            };
            assert_eq!(release.newer(&current).unwrap().is_some(), newer);
        }
    }

    #[test]
    fn requires_the_signature_for_the_same_package() {
        let release = Release {
            tag_name: "v0.10.0".into(),
            assets: [
                "Fauve-aarch64.app.tar.gz",
                "Fauve-x86_64.app.tar.gz",
                "Fauve-x86_64.app.tar.gz.sig",
                "Fauve_0.10.0_x64-setup.exe",
                "Fauve_0.10.0_x64-setup.exe.sig",
                "Fauve_0.10.0_x64_en-US.msi",
            ]
            .iter()
            .enumerate()
            .map(|(i, name)| Asset {
                name: name.to_string(),
                id: i as u64,
            })
            .collect(),
        };
        assert_eq!(release.package("Fauve-x86_64.app.tar.gz"), Ok((1, 2)));
        assert_eq!(
            release.package("Fauve-aarch64.app.tar.gz"),
            Err(UNAVAILABLE)
        );
        assert_eq!(release.package(".exe"), Ok((3, 4)));
        assert_eq!(release.package(".msi"), Err(UNAVAILABLE));
    }
}
