use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fauve_supervisor::{
    child_path, http_get, locate_bundle, npm_bin, npm_prefix, probe_health, Bundle, Control, Mode,
    SupervisorConfig, SupervisorHandle,
};
use serde::{Deserialize, Serialize};

// Finder does not source the owner's shell profile. Keep the configured PATH
// first, then look for Node and globally installed ACPs in local nvm installs.
#[cfg(all(unix, feature = "client-only"))]
fn coder_path(path: std::ffi::OsString, nvm: &Path) -> std::ffi::OsString {
    let mut bins = Vec::new();
    if let Ok(entries) = std::fs::read_dir(nvm.join("versions/node")) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(version) = name
                .to_str()
                .and_then(|s| s.strip_prefix('v'))
                .and_then(|s| semver::Version::parse(s).ok())
            else {
                continue;
            };
            let bin = entry.path().join("bin");
            if version.major >= 22 && bin.join("node").is_file() {
                bins.push((version, bin));
            }
        }
    }
    bins.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    std::env::join_paths(std::env::split_paths(&path).chain(bins.into_iter().map(|(_, p)| p)))
        .unwrap_or(path)
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupFile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install_mode: Option<String>,
    #[serde(default)]
    pub desktop_updates_disabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tls: Option<[String; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tailnet_host: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostKind {
    Client,
    Dev,
    Bundled,
    External,
    Missing,
}

pub struct HostSetup {
    pub kind: HostKind,
    pub gateway_url: String,
    pub default_data_dir: PathBuf,
    pub log_file: Option<PathBuf>,
    setup_file: PathBuf,
    setup: Mutex<SetupFile>,
    base: SupervisorConfig,
    bundle: Option<Bundle>,
    app_data: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupState {
    pub kind: &'static str,
    pub install_mode: Option<String>,
    pub gateway_url: String,
    pub data_dir: Option<String>,
    pub default_data_dir: String,
    pub needs_data_dir: bool,
    pub wizard: bool,
    pub log_file: Option<String>,
}

impl HostSetup {
    pub fn resolve(
        base: SupervisorConfig,
        bundle_root: Option<PathBuf>,
        config_dir: PathBuf,
        app_data: PathBuf,
        log_dir: PathBuf,
        gateway_answers: impl FnOnce(&str) -> bool,
    ) -> (Self, SupervisorConfig) {
        let setup_file = config_dir.join("setup.json");
        let setup = read_setup(&setup_file);
        let default_data_dir = app_data.join("data");
        let bundle = bundle_root.as_deref().and_then(locate_bundle);
        let kind = if base.mode() == Mode::Client || setup.install_mode.as_deref() == Some("client")
        {
            HostKind::Client
        } else if base.script_path.is_some() {
            HostKind::Dev
        } else if bundle.is_none() {
            HostKind::Missing
        } else if setup.data_dir.is_none() && gateway_answers(&base.gateway_url) {
            HostKind::External
        } else {
            HostKind::Bundled
        };
        let log_file = (kind == HostKind::Bundled).then(|| log_dir.join("gateway.log"));
        let host = Self {
            kind,
            gateway_url: base.gateway_url.clone(),
            default_data_dir,
            log_file,
            setup_file,
            setup: Mutex::new(setup),
            base,
            bundle,
            app_data,
        };
        let config = host.config();
        (host, config)
    }

    pub fn current(&self) -> SetupFile {
        self.setup
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn codex_login_command(&self) -> Option<std::process::Command> {
        let state = self.state();
        if !state.wizard || state.needs_data_dir {
            return None;
        }
        let bundle = self.bundle.as_ref()?;
        // Use the official CLI installed alongside codex-acp. Never download a
        // package or take an executable path or arguments from the webview.
        let prefix = npm_prefix(&self.app_data);
        let modules = prefix.join(if cfg!(windows) {
            "node_modules"
        } else {
            "lib/node_modules"
        });
        let cli =
            modules.join("@agentclientprotocol/codex-acp/node_modules/@openai/codex/bin/codex.js");
        if !cli.is_file() {
            return None;
        }
        let mut command = std::process::Command::new(&bundle.node);
        command
            .arg(cli)
            .arg("login")
            .current_dir(prefix)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        Some(command)
    }

    pub fn coder_command(&self) -> Option<(std::process::Command, Option<tempfile::TempPath>)> {
        // Client releases have no gateway resources (Windows ships just the exe).
        // Keep a private, unique copy of the bundled worker for this child's lifetime.
        #[cfg(feature = "client-only")]
        if self.kind == HostKind::Client && self.bundle.is_none() {
            use std::io::Write;
            let mut file = tempfile::Builder::new().suffix(".cjs").tempfile().ok()?;
            file.write_all(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/coder-client.cjs"
            )))
            .ok()?;
            let entry = file.into_temp_path();
            let mut command = std::process::Command::new(&self.base.node_bin);
            let path = child_path(
                Path::new(&self.base.node_bin)
                    .parent()
                    .unwrap_or(Path::new("")),
                &npm_bin(&npm_prefix(&self.app_data)),
                std::env::var_os("PATH"),
            );
            #[cfg(unix)]
            let path = {
                let nvm = std::env::var_os("NVM_DIR")
                    .map(PathBuf::from)
                    .or_else(|| std::env::home_dir().map(|home| home.join(".nvm")));
                match nvm.filter(|dir| dir.is_absolute()) {
                    Some(dir) => coder_path(path, &dir),
                    None => path,
                }
            };
            command.env("PATH", path).arg(&entry);
            return Some((command, Some(entry)));
        }
        let (mut command, script) = if let Some(bundle) = &self.bundle {
            let mut command = std::process::Command::new(&bundle.node);
            let prefix = npm_prefix(&self.app_data);
            command
                .env(
                    "PATH",
                    child_path(
                        &bundle.node_dir(),
                        &npm_bin(&prefix),
                        std::env::var_os("PATH"),
                    ),
                )
                .env("NPM_CONFIG_PREFIX", prefix);
            (command, bundle.script.clone())
        } else {
            (
                std::process::Command::new(&self.base.node_bin),
                match &self.base.script_path {
                    Some(script) => PathBuf::from(script),
                    None if cfg!(debug_assertions) => PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                        .join("../../gateway/dist/index.js"),
                    None => return None,
                },
            )
        };
        let entry = script.with_file_name("coder-client.js");
        if !entry.is_file() {
            return None;
        }
        command.arg("--experimental-sqlite").arg(entry);
        Some((command, None))
    }

    pub fn config(&self) -> SupervisorConfig {
        if self.kind == HostKind::Client {
            return SupervisorConfig {
                fauve_mode: Some("client".into()),
                ..self.base.clone()
            };
        }
        let (HostKind::Bundled, Some(bundle)) = (self.kind, self.bundle.as_ref()) else {
            return self.base.clone();
        };
        let setup = self.current();
        let data_dir = setup
            .data_dir
            .clone()
            .map(PathBuf::from)
            .unwrap_or_else(|| self.default_data_dir.clone());
        let prefix = npm_prefix(&self.app_data);
        let mut env = vec![
            (
                "FAUVE_DATA_DIR".to_string(),
                data_dir.to_string_lossy().to_string(),
            ),
            (
                "PATH".to_string(),
                child_path(
                    &bundle.node_dir(),
                    &npm_bin(&prefix),
                    std::env::var_os("PATH"),
                )
                .to_string_lossy()
                .to_string(),
            ),
            (
                "NPM_CONFIG_PREFIX".to_string(),
                prefix.to_string_lossy().to_string(),
            ),
        ];
        if let Some(name) = setup.tailnet_host {
            env.extend([
                ("FAUVE_TAILSCALE".into(), "serve".into()),
                ("FAUVE_TAILSCALE_HOSTNAME".into(), name),
            ]);
        }
        if let Some([cert, key, port]) = setup
            .tls
            .filter(|[cert, key, _]| Path::new(cert).is_file() && Path::new(key).is_file())
        {
            env.extend([
                ("FAUVE_TLS_CERT".into(), cert),
                ("FAUVE_TLS_KEY".into(), key),
                ("FAUVE_TLS_PORT".into(), port),
            ]);
        }
        if let Some(web) = &bundle.web_root {
            env.push((
                "FAUVE_WEB_ROOT".to_string(),
                web.to_string_lossy().to_string(),
            ));
        }
        SupervisorConfig {
            script_path: Some(bundle.script.to_string_lossy().to_string()),
            node_bin: bundle.node.to_string_lossy().to_string(),
            extra_env: env,
            log_file: self.log_file.clone(),
            start_held: setup.data_dir.is_none(),
            ..self.base.clone()
        }
    }

    pub fn state(&self) -> SetupState {
        let setup = self.current();
        let client = setup.install_mode.as_deref() == Some("client");
        let bundled = self.kind == HostKind::Bundled && !client;
        let unpaired = self.kind == HostKind::Client
            && self.bundle.is_none()
            && setup.install_mode.is_none()
            && setup.data_dir.is_none();
        SetupState {
            install_mode: setup.install_mode.clone(),
            gateway_url: self.gateway_url.clone(),
            kind: match self.kind {
                _ if client => "client",
                HostKind::Client => "client",
                HostKind::Dev => "dev",
                HostKind::Bundled => "bundled",
                HostKind::External => "external",
                HostKind::Missing => "missing",
            },
            data_dir: setup.data_dir.clone(),
            default_data_dir: self.default_data_dir.to_string_lossy().to_string(),
            needs_data_dir: bundled && setup.data_dir.is_none(),
            wizard: (bundled || unpaired) && setup.completed_at.is_none(),
            log_file: self
                .log_file
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
        }
    }

    pub fn choose_data_dir(
        &self,
        raw: &str,
        mode: &str,
        supervisor: &SupervisorHandle,
    ) -> Result<(), String> {
        if self.kind != HostKind::Bundled
            || !self.state().wizard
            || !matches!(mode, "server" | "both")
        {
            return Err("This app does not run its own server".to_string());
        }
        if self.current().data_dir.is_some() {
            return Err("The data folder is already set".to_string());
        }
        let folder = checked_data_dir(raw)?;
        let mut next = self.current();
        next.install_mode = Some(mode.into());
        next.data_dir = Some(folder.to_string_lossy().to_string());
        self.save(next)?;
        supervisor.send(Control::Reconfigure(self.config()));
        supervisor.send(Control::Start);
        Ok(())
    }

    pub fn finish_wizard(&self, mode: &str) -> Result<(), String> {
        let mut next = self.current();
        let expected = if next.data_dir.is_some() {
            next.install_mode.as_deref().unwrap_or("both")
        } else {
            "client"
        };
        if !self.state().wizard || mode != expected {
            return Err("Cannot change this installation".into());
        }
        next.install_mode = Some(mode.into());
        next.completed_at = Some(now_secs());
        self.save(next)
    }

    pub fn save(&self, next: SetupFile) -> Result<(), String> {
        write_setup(&self.setup_file, &next)?;
        *self
            .setup
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = next;
        Ok(())
    }

    pub fn can_discover_gateways(&self) -> bool {
        let state = self.state();
        state.wizard && (self.kind == HostKind::Client || state.needs_data_dir)
    }

    pub fn controls_gateway(&self) -> bool {
        matches!(self.kind, HostKind::Bundled | HostKind::Dev)
            && self.current().install_mode.as_deref() != Some("client")
    }

    pub fn stop_warning(&self) -> Option<String> {
        let token = std::env::var("FAUVE_GATEWAY_TOKEN").ok();
        let answer = http_get(
            &self.gateway_url,
            "/v1/host/activity",
            token.as_deref(),
            Duration::from_secs(2),
        );
        match answer {
            Some((200, body)) => activity_warning(&body),
            _ if probe_health(&self.gateway_url, Duration::from_secs(2)) => Some(
                "Fauve could not check whether an agent is working. A running turn or job would be cut off."
                    .to_string(),
            ),
            _ => None,
        }
    }
}

#[derive(Deserialize)]
struct Activity {
    turns: u32,
    jobs: u32,
    golems: Vec<ActivityGolem>,
}

#[derive(Deserialize)]
struct ActivityGolem {
    name: String,
}

pub fn activity_warning(body: &str) -> Option<String> {
    let Ok(activity) = serde_json::from_str::<Activity>(body) else {
        return Some(
            "Fauve could not check whether an agent is working. A running turn or job would be cut off."
                .to_string(),
        );
    };
    if activity.turns == 0 && activity.jobs == 0 {
        return None;
    }
    let mut parts = Vec::new();
    if activity.turns > 0 {
        parts.push(plural(activity.turns, "running turn", "running turns"));
    }
    if activity.jobs > 0 {
        parts.push(plural(activity.jobs, "background job", "background jobs"));
    }
    let names: Vec<&str> = activity
        .golems
        .iter()
        .map(|golem| golem.name.as_str())
        .collect();
    let who = match names.as_slice() {
        [] => "An agent is".to_string(),
        [one] => format!("{one} is"),
        [first @ .., last] => format!("{} and {last} are", first.join(", ")),
    };
    let them = if activity.turns + activity.jobs == 1 {
        "it"
    } else {
        "them"
    };
    Some(format!(
        "{who} working: {}. Stopping the server cuts {them} off.",
        parts.join(" and ")
    ))
}

fn plural(count: u32, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

fn checked_data_dir(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 1024 {
        return Err("Choose a folder".to_string());
    }
    let folder = PathBuf::from(trimmed);
    if !folder.is_absolute() {
        return Err("Choose a full folder path".to_string());
    }
    std::fs::create_dir_all(&folder).map_err(|_| "Fauve cannot create that folder".to_string())?;
    let probe = folder.join(".fauve-write-check");
    std::fs::write(&probe, b"ok").map_err(|_| "Fauve cannot write in that folder".to_string())?;
    let _ = std::fs::remove_file(probe);
    Ok(folder)
}

fn read_setup(path: &Path) -> SetupFile {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_setup(path: &Path, setup: &SetupFile) -> Result<(), String> {
    let unsaved = || "Fauve could not save its setup".to_string();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| unsaved())?;
    }
    let text = serde_json::to_string_pretty(setup).map_err(|_| unsaved())?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, text).map_err(|_| unsaved())?;
    std::fs::rename(&temporary, path).map_err(|_| unsaved())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("fauve-host-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn bundle(root: &Path) -> PathBuf {
        let gateway = root.join("resources/gateway");
        for file in [
            fauve_supervisor::node_in(&gateway),
            gateway.join("app/dist/index.js"),
            gateway.join("web/index.html"),
        ] {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "").unwrap();
        }
        gateway
    }

    fn resolve(root: &Path, answers: bool) -> (HostSetup, SupervisorConfig) {
        HostSetup::resolve(
            SupervisorConfig::default(),
            Some(bundle(root)),
            root.join("config"),
            root.join("data-home"),
            root.join("logs"),
            |_| answers,
        )
    }

    #[cfg(all(unix, feature = "client-only"))]
    #[test]
    fn coder_finds_nvm_agents_without_loading_shell_configuration() {
        let root = scratch("nvm");
        let versions = root.join("versions/node");
        for name in ["v20.0.0", "v22.1.1", "v24.16.0", "random"] {
            let bin = versions.join(name).join("bin");
            fs::create_dir_all(&bin).unwrap();
            fs::write(bin.join("node"), "").unwrap();
        }
        let path = coder_path("/usr/bin".into(), &root);
        assert_eq!(
            std::env::split_paths(&path).collect::<Vec<_>>(),
            vec![
                PathBuf::from("/usr/bin"),
                versions.join("v24.16.0/bin"),
                versions.join("v22.1.1/bin")
            ]
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn standalone_client_pairs_once_without_a_gateway() {
        let root = scratch("standalone");
        let launch = || {
            HostSetup::resolve(
                SupervisorConfig {
                    fauve_mode: Some("client".into()),
                    ..SupervisorConfig::default()
                },
                None,
                root.join("config"),
                root.join("data-home"),
                root.join("logs"),
                |_| panic!("a client must not probe a local gateway"),
            )
        };
        let (host, config) = launch();
        assert_eq!(config.mode(), Mode::Client);
        assert_eq!(config.script_path, None);
        assert_eq!(host.state().kind, "client");
        #[cfg(feature = "client-only")]
        {
            let (mut command, worker) = host.coder_command().unwrap();
            let entry = worker.as_ref().unwrap().to_path_buf();
            assert!(entry.is_file());
            assert!(command
                .stdin(std::process::Stdio::null())
                .status()
                .unwrap()
                .success());
            drop(worker);
            assert!(!entry.exists());
        }
        assert!(host.state().wizard && !host.state().needs_data_dir);
        assert!(host.can_discover_gateways());
        assert!(!host.controls_gateway());
        assert!(host.finish_wizard("server").is_err());
        host.finish_wizard("client").unwrap();
        assert!(!host.can_discover_gateways());
        let (again, _) = launch();
        assert!(!again.state().wizard && !again.controls_gateway());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_first_launch_waits_for_the_data_folder() {
        let root = scratch("first");
        let (host, config) = resolve(&root, false);
        assert_eq!(host.kind, HostKind::Bundled);
        assert!(config.start_held);
        assert_eq!(config.log_file, Some(root.join("logs/gateway.log")));
        let state = host.state();
        assert!(state.needs_data_dir && state.wizard);
        assert!(host.can_discover_gateways());
        assert_eq!(state.kind, "bundled");
        assert!(config
            .extra_env
            .iter()
            .any(|(key, value)| key == "FAUVE_WEB_ROOT" && value.ends_with("web")));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn only_a_gateway_in_setup_can_launch_the_installed_codex_login() {
        let root = scratch("login");
        let (host, config) = resolve(&root, false);
        let prefix = npm_prefix(&host.app_data);
        let modules = prefix.join(if cfg!(windows) {
            "node_modules"
        } else {
            "lib/node_modules"
        });
        let cli =
            modules.join("@agentclientprotocol/codex-acp/node_modules/@openai/codex/bin/codex.js");
        fs::create_dir_all(cli.parent().unwrap()).unwrap();
        fs::write(&cli, "").unwrap();
        assert!(host.codex_login_command().is_none());
        host.save(SetupFile {
            data_dir: Some(root.join("data").to_string_lossy().to_string()),
            ..SetupFile::default()
        })
        .unwrap();
        let command = host.codex_login_command().unwrap();
        assert_eq!(
            command.get_program(),
            std::ffi::OsStr::new(&config.node_bin)
        );
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [cli.as_os_str(), std::ffi::OsStr::new("login")]
        );
        host.finish_wizard("both").unwrap();
        assert!(host.codex_login_command().is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn desktop_updates_default_on_and_an_opt_out_survives_restart() {
        let root = scratch("desktop-updates");
        let (host, _) = resolve(&root, false);
        fs::create_dir_all(root.join("config")).unwrap();
        fs::write(&host.setup_file, r#"{"installMode":"client"}"#).unwrap();
        let (host, _) = resolve(&root, false);
        let mut setup = host.current();
        assert!(!setup.desktop_updates_disabled);
        setup.desktop_updates_disabled = true;
        host.save(setup).unwrap();
        let (host, _) = resolve(&root, false);
        assert!(host.current().desktop_updates_disabled);
        assert_eq!(host.kind, HostKind::Client);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn client_only_keeps_the_bundled_server_off_after_restart() {
        let root = scratch("client-only");
        let (host, _) = resolve(&root, false);
        host.save(SetupFile {
            install_mode: Some("client".into()),
            ..SetupFile::default()
        })
        .unwrap();
        let (host, config) = resolve(&root, false);
        assert_eq!(host.kind, HostKind::Client);
        assert_eq!(config.mode(), Mode::Client);
        let entry = root.join("resources/gateway/app/dist/coder-client.js");
        assert!(host.coder_command().is_none());
        fs::write(&entry, "").unwrap();
        let (command, _) = host.coder_command().unwrap();
        assert_eq!(command.get_args().last(), Some(entry.as_os_str()));
        assert!(!host.state().wizard && !host.controls_gateway());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn phone_setup_passes_paths_and_the_private_hostname_to_the_gateway() {
        let root = scratch("phone");
        let (host, _) = resolve(&root, false);
        let cert = root.join("cert.pem");
        let key = root.join("key.pem");
        fs::write(&cert, "certificate").unwrap();
        fs::write(&key, "test data").unwrap();
        host.save(SetupFile {
            tailnet_host: Some("mini.ts.net".into()),
            tls: Some([
                cert.to_string_lossy().to_string(),
                key.to_string_lossy().to_string(),
                "4938".into(),
            ]),
            ..SetupFile::default()
        })
        .unwrap();
        let (_, config) = resolve(&root, false);
        assert!(config
            .extra_env
            .contains(&("FAUVE_TAILSCALE_HOSTNAME".into(), "mini.ts.net".into())));
        assert!(config
            .extra_env
            .contains(&("FAUVE_TLS_KEY".into(), key.to_string_lossy().to_string())));
        fs::remove_file(key).unwrap();
        assert!(!host
            .config()
            .extra_env
            .iter()
            .any(|(name, _)| name.starts_with("FAUVE_TLS_")));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_chosen_folder_is_saved_and_used() {
        let root = scratch("chosen");
        let (host, _) = resolve(&root, false);
        let supervisor = fauve_supervisor::spawn_supervisor(SupervisorConfig {
            gateway_url: "http://100.64.0.9:4937".to_string(),
            ..SupervisorConfig::default()
        });
        let chosen = root.join("My Fauve");
        host.choose_data_dir(chosen.to_str().unwrap(), "server", &supervisor)
            .unwrap();
        assert!(chosen.is_dir());
        assert_eq!(
            host.choose_data_dir(chosen.to_str().unwrap(), "server", &supervisor),
            Err("The data folder is already set".to_string())
        );
        let config = host.config();
        assert!(!config.start_held);
        assert!(config.extra_env.contains(&(
            "FAUVE_DATA_DIR".to_string(),
            chosen.to_string_lossy().to_string()
        )));
        let (resumed, _) = resolve(&root, false);
        assert!(resumed.state().wizard);
        assert!(!resumed.can_discover_gateways());
        assert_eq!(resumed.state().install_mode.as_deref(), Some("server"));
        assert!(resumed.finish_wizard("client").is_err());
        assert!(resumed.finish_wizard("both").is_err());
        resumed.finish_wizard("server").unwrap();
        let (again, config) = resolve(&root, true);
        assert_eq!(again.kind, HostKind::Bundled);
        assert!(!config.start_held);
        assert!(!again.state().wizard);
        supervisor.stop_and_join();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn client_finishes_without_a_folder_or_local_server() {
        let root = scratch("pair-client");
        let (host, _) = resolve(&root, false);
        assert!(host.finish_wizard("both").is_err());
        host.finish_wizard("client").unwrap();
        assert!(!host.controls_gateway() && !host.state().wizard);
        assert_eq!(host.state().kind, "client");
        let (again, config) = resolve(&root, false);
        assert_eq!(again.kind, HostKind::Client);
        assert_eq!(config.mode(), Mode::Client);
        assert!(again.current().data_dir.is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_relative_or_empty_folder_is_refused() {
        assert!(checked_data_dir("").is_err());
        assert!(checked_data_dir("fauve/data").is_err());
    }

    #[test]
    fn a_gateway_already_running_at_first_launch_is_used_as_is() {
        let root = scratch("external");
        let (host, config) = resolve(&root, true);
        assert_eq!(host.kind, HostKind::External);
        assert_eq!(config.script_path, None);
        assert!(!host.state().wizard);
        assert!(!host.controls_gateway());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_dev_script_wins_over_the_bundle() {
        let root = scratch("dev");
        let (host, config) = HostSetup::resolve(
            SupervisorConfig {
                script_path: Some("/repo/apps/gateway/dist/index.js".to_string()),
                ..SupervisorConfig::default()
            },
            Some(bundle(&root)),
            root.join("config"),
            root.join("data-home"),
            root.join("logs"),
            |_| false,
        );
        assert_eq!(host.kind, HostKind::Dev);
        assert_eq!(config.node_bin, "node");
        assert!(!host.state().wizard);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_warning_names_who_works() {
        assert_eq!(
            activity_warning(r#"{"turns":0,"jobs":0,"golems":[]}"#),
            None
        );
        assert_eq!(
            activity_warning(
                r#"{"turns":2,"jobs":1,"golems":[{"id":"a","name":"Atlas","turns":1,"jobs":1},{"id":"b","name":"Chef","turns":1,"jobs":0}]}"#
            ),
            Some(
                "Atlas and Chef are working: 2 running turns and 1 background job. Stopping the server cuts them off."
                    .to_string()
            )
        );
        assert_eq!(
            activity_warning(
                r#"{"turns":1,"jobs":0,"golems":[{"id":"a","name":"Atlas","turns":1,"jobs":0}]}"#
            ),
            Some("Atlas is working: 1 running turn. Stopping the server cuts it off.".to_string())
        );
        assert!(activity_warning("not json").is_some());
    }
}
