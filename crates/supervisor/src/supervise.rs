use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::machine::{Action, Machine, Mode, Phase};
use crate::probe::{gateway_endpoint, probe_health};

#[derive(Clone)]
pub struct Launch {
    pub program: String,
    pub args: Vec<String>,
    pub host: String,
    pub port: u16,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub log_file: Option<PathBuf>,
}

#[derive(Clone, Debug)]
pub struct SupervisorConfig {
    pub gateway_url: String,
    pub fauve_mode: Option<String>,
    pub script_path: Option<String>,
    pub node_bin: String,
    pub extra_env: Vec<(String, String)>,
    pub log_file: Option<PathBuf>,
    pub start_held: bool,
}

impl Default for SupervisorConfig {
    fn default() -> Self {
        Self {
            gateway_url: "http://127.0.0.1:4937".to_string(),
            fauve_mode: None,
            script_path: None,
            node_bin: "node".to_string(),
            extra_env: Vec::new(),
            log_file: None,
            start_held: false,
        }
    }
}

pub const LOG_ROTATE_BYTES: u64 = 10 * 1024 * 1024;

impl SupervisorConfig {
    pub fn from_env() -> Self {
        Self {
            gateway_url: env_or("FAUVE_GATEWAY_URL", "http://127.0.0.1:4937"),
            fauve_mode: std::env::var("FAUVE_MODE")
                .ok()
                .filter(|value| !value.trim().is_empty()),
            script_path: std::env::var("FAUVE_GATEWAY_SCRIPT")
                .ok()
                .filter(|value| !value.trim().is_empty()),
            node_bin: env_or("FAUVE_NODE", "node"),
            ..Self::default()
        }
    }

    pub fn mode(&self) -> Mode {
        crate::resolve_mode(&self.gateway_url, self.fauve_mode.as_deref())
    }

    pub fn script_ready(&self) -> bool {
        self.script_path
            .as_deref()
            .is_some_and(|path| Path::new(path).is_file())
    }

    pub fn launch(&self) -> Option<Launch> {
        let script = self.script_path.clone()?;
        let script_path = PathBuf::from(&script);
        if !script_path.is_file() {
            return None;
        }
        let (host, port) =
            gateway_endpoint(&self.gateway_url).unwrap_or_else(|| ("127.0.0.1".to_string(), 4937));
        Some(Launch {
            program: self.node_bin.clone(),
            args: vec!["--experimental-sqlite".to_string(), script],
            host,
            port,
            cwd: script_cwd(&script_path),
            env: self.extra_env.clone(),
            log_file: self.log_file.clone(),
        })
    }

    fn machine(&self) -> Machine {
        if self.start_held {
            Machine::held(self.mode(), self.script_ready())
        } else {
            Machine::new(self.mode(), self.script_ready())
        }
    }
}

#[derive(Clone, Debug)]
pub enum Control {
    Start,
    Stop,
    Restart,
    Reconfigure(SupervisorConfig),
}

pub trait ChildProcess {
    fn exited(&mut self) -> bool;
    fn kill(&mut self);
}

pub trait Spawner {
    type Child: ChildProcess;
    fn spawn(&mut self, launch: &Launch) -> Result<Self::Child, ()>;
}

pub struct Supervisor<S: Spawner> {
    machine: Machine,
    spawner: S,
    child: Option<S::Child>,
    launch: Option<Launch>,
}

impl<S: Spawner> Supervisor<S> {
    pub fn new(config: SupervisorConfig, spawner: S) -> Self {
        let mode = config.mode();
        let launch = if mode == Mode::Host {
            config.launch()
        } else {
            None
        };
        Self {
            machine: config.machine(),
            launch,
            spawner,
            child: None,
        }
    }

    pub fn control(&mut self, control: Control) {
        match control {
            Control::Start => self.machine.release(),
            Control::Stop => self.machine.hold(),
            Control::Restart => self.machine.restart(),
            Control::Reconfigure(config) => {
                let mode = config.mode();
                self.launch = if mode == Mode::Host {
                    config.launch()
                } else {
                    None
                };
                self.machine.set_mode(mode, self.launch.is_some());
                if mode == Mode::Host && self.child.is_some() {
                    self.machine.restart();
                }
            }
        }
    }

    pub fn phase(&self) -> Phase {
        self.machine.phase()
    }

    pub fn request_stop(&mut self) {
        self.machine.request_stop();
    }

    pub fn reconcile(&mut self, now_ms: u64, mut healthy: impl FnMut() -> bool) {
        let exited = match self.child.as_mut() {
            Some(child) => child.exited(),
            None => false,
        };
        let is_healthy = if self.child.is_some() && !exited {
            healthy()
        } else {
            false
        };
        match self.machine.tick(now_ms, is_healthy, exited) {
            Action::Idle => {
                if exited {
                    self.child = None;
                }
            }
            Action::StopChild => {
                if let Some(mut child) = self.child.take() {
                    child.kill();
                }
                self.machine.observe_child_gone(now_ms);
            }
            Action::Spawn => {
                self.child = None;
                let Some(launch) = self.launch.clone() else {
                    self.machine.observe_spawn_failed(now_ms);
                    return;
                };
                match self.spawner.spawn(&launch) {
                    Ok(child) => {
                        self.child = Some(child);
                        self.machine.observe_started(now_ms);
                    }
                    Err(()) => self.machine.observe_spawn_failed(now_ms),
                }
            }
        }
    }
}

pub struct NodeSpawner;

pub struct NodeChild {
    child: Option<Child>,
}

const STOP_GRACE: Duration = Duration::from_secs(5);

#[cfg(unix)]
fn send_sigterm(child: &Child) {
    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    const SIGTERM: i32 = 15;
    if let Ok(pid) = i32::try_from(child.id()) {
        if pid > 0 {
            // SAFETY: pid > 0 targets only the spawned child process, never the process group.
            unsafe {
                let _ = kill(pid, SIGTERM);
            }
        }
    }
}

fn terminate_child(child: &mut Child, grace: Duration) {
    #[cfg(unix)]
    {
        match child.try_wait() {
            Ok(None) => {}
            _ => return,
        }
        send_sigterm(child);
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) => thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
    }
    #[cfg(not(unix))]
    let _ = grace;
    let _ = child.kill();
    let _ = child.wait();
}

impl ChildProcess for NodeChild {
    fn exited(&mut self) -> bool {
        let Some(child) = self.child.as_mut() else {
            return true;
        };
        match child.try_wait() {
            Ok(Some(_)) => {
                self.child = None;
                true
            }
            Ok(None) => false,
            Err(_) => {
                self.child = None;
                true
            }
        }
    }

    fn kill(&mut self) {
        if let Some(mut child) = self.child.take() {
            terminate_child(&mut child, STOP_GRACE);
        }
    }
}

impl Spawner for NodeSpawner {
    type Child = NodeChild;

    fn spawn(&mut self, launch: &Launch) -> Result<Self::Child, ()> {
        let mut command = Command::new(&launch.program);
        command
            .args(&launch.args)
            .current_dir(&launch.cwd)
            .envs(launch.env.iter().map(|(key, value)| (key, value)))
            .env("FAUVE_HOST", &launch.host)
            .env("FAUVE_PORT", launch.port.to_string())
            .env("FAUVE_PARENT_PID", std::process::id().to_string())
            .stdin(Stdio::null());
        match launch.log_file.as_deref().and_then(open_log) {
            Some((out, err)) => {
                command.stdout(Stdio::from(out)).stderr(Stdio::from(err));
            }
            None => {
                command.stdout(Stdio::inherit()).stderr(Stdio::inherit());
            }
        }
        hide_console(&mut command);
        match command.spawn() {
            Ok(child) => Ok(NodeChild { child: Some(child) }),
            Err(_) => Err(()),
        }
    }
}

pub fn open_log(path: &Path) -> Option<(File, File)> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).ok()?;
    }
    if fs::metadata(path).is_ok_and(|meta| meta.len() > LOG_ROTATE_BYTES) {
        let mut rotated = path.as_os_str().to_owned();
        rotated.push(".1");
        let _ = fs::rename(path, PathBuf::from(rotated));
    }
    let out = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .ok()?;
    let err = out.try_clone().ok()?;
    Some((out, err))
}

#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

pub struct SupervisorHandle {
    phase: Arc<Mutex<Phase>>,
    stop: Arc<AtomicBool>,
    controls: Arc<Mutex<Vec<Control>>>,
    join: Mutex<Option<JoinHandle<()>>>,
}

impl SupervisorHandle {
    pub fn phase(&self) -> Phase {
        *self
            .phase
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn phase_name(&self) -> String {
        self.phase().as_str().to_string()
    }

    pub fn send(&self, control: Control) {
        self.controls
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(control);
    }

    pub fn stop_and_join(&self) {
        self.stop.store(true, Ordering::SeqCst);
        let handle = self
            .join
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        if let Some(handle) = handle {
            let _ = handle.join();
        }
    }
}

pub fn spawn_supervisor(config: SupervisorConfig) -> SupervisorHandle {
    let initial = config.machine().phase();
    let phase = Arc::new(Mutex::new(initial));
    let stop = Arc::new(AtomicBool::new(false));
    let controls = Arc::new(Mutex::new(Vec::new()));
    let phase_thread = Arc::clone(&phase);
    let stop_thread = Arc::clone(&stop);
    let controls_thread = Arc::clone(&controls);
    let join = thread::Builder::new()
        .name("fauve-gateway".to_string())
        .spawn(move || run_loop(config, phase_thread, stop_thread, controls_thread))
        .ok();
    SupervisorHandle {
        phase,
        stop,
        controls,
        join: Mutex::new(join),
    }
}

fn run_loop(
    config: SupervisorConfig,
    phase: Arc<Mutex<Phase>>,
    stop: Arc<AtomicBool>,
    controls: Arc<Mutex<Vec<Control>>>,
) {
    let mut gateway_url = config.gateway_url.clone();
    let mut supervisor = Supervisor::new(config, NodeSpawner);
    let origin = Instant::now();
    loop {
        let stopping = stop.load(Ordering::SeqCst);
        if stopping {
            supervisor.request_stop();
        }
        let pending: Vec<Control> = std::mem::take(
            &mut *controls
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
        );
        for control in pending {
            if let Control::Reconfigure(config) = &control {
                gateway_url = config.gateway_url.clone();
            }
            supervisor.control(control);
        }
        let now = elapsed_ms(origin);
        supervisor.reconcile(now, || {
            !stopping && probe_health(&gateway_url, Duration::from_secs(2))
        });
        publish(&phase, supervisor.phase());
        if supervisor.phase() == Phase::Stopped {
            break;
        }
        let pause = match supervisor.phase() {
            Phase::Unavailable | Phase::Remote | Phase::Stopped | Phase::Paused => 1_000,
            _ => 200,
        };
        sleep_interruptible(pause, &stop, &controls);
    }
}

fn publish(phase: &Mutex<Phase>, value: Phase) {
    *phase
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = value;
}

fn elapsed_ms(origin: Instant) -> u64 {
    u64::try_from(origin.elapsed().as_millis()).unwrap_or(u64::MAX)
}

fn sleep_interruptible(total_ms: u64, stop: &AtomicBool, controls: &Mutex<Vec<Control>>) -> bool {
    let mut left = total_ms;
    while left > 0 {
        if stop.load(Ordering::SeqCst) {
            return false;
        }
        let waiting = !controls
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .is_empty();
        if waiting {
            return true;
        }
        let step = left.min(50);
        thread::sleep(Duration::from_millis(step));
        left -= step;
    }
    true
}

fn script_cwd(script: &Path) -> PathBuf {
    let Some(parent) = script.parent() else {
        return PathBuf::from(".");
    };
    if parent.as_os_str().is_empty() {
        return PathBuf::from(".");
    }
    if parent.file_name().and_then(|name| name.to_str()) == Some("dist") {
        return parent
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
    }
    parent.to_path_buf()
}

fn env_or(key: &str, fallback: &str) -> String {
    match std::env::var(key) {
        Ok(value) if !value.trim().is_empty() => value.trim().to_string(),
        _ => fallback.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct FakeChild {
        log: Arc<Mutex<Log>>,
        exit_flag: Arc<AtomicBool>,
    }

    #[derive(Default)]
    struct Log {
        spawns: usize,
        kills: usize,
    }

    impl ChildProcess for FakeChild {
        fn exited(&mut self) -> bool {
            self.exit_flag.load(Ordering::SeqCst)
        }

        fn kill(&mut self) {
            self.log.lock().unwrap().kills += 1;
            self.exit_flag.store(true, Ordering::SeqCst);
        }
    }

    struct FakeSpawner {
        log: Arc<Mutex<Log>>,
        exits: Vec<Arc<AtomicBool>>,
        fail: bool,
    }

    impl Spawner for FakeSpawner {
        type Child = FakeChild;

        fn spawn(&mut self, launch: &Launch) -> Result<Self::Child, ()> {
            assert_eq!(launch.program, "node");
            assert_eq!(launch.args[0], "--experimental-sqlite");
            assert_eq!(launch.host, "127.0.0.1");
            assert_eq!(launch.port, 4937);
            if self.fail {
                return Err(());
            }
            self.log.lock().unwrap().spawns += 1;
            let exit_flag = Arc::new(AtomicBool::new(false));
            self.exits.push(Arc::clone(&exit_flag));
            Ok(FakeChild {
                log: Arc::clone(&self.log),
                exit_flag,
            })
        }
    }

    fn host_config(name: &str) -> SupervisorConfig {
        let path =
            std::env::temp_dir().join(format!("fauve-supervisor-{name}-{}.js", std::process::id()));
        fs::write(&path, "process.exit(0)\n").unwrap();
        SupervisorConfig {
            gateway_url: "http://127.0.0.1:4937".to_string(),
            fauve_mode: None,
            script_path: Some(path.to_string_lossy().to_string()),
            node_bin: "node".to_string(),
            ..SupervisorConfig::default()
        }
    }

    #[test]
    fn reconcile_spawns_restarts_and_stops() {
        let log = Arc::new(Mutex::new(Log::default()));
        let config = host_config("reconcile");
        let mut supervisor = Supervisor::new(
            config.clone(),
            FakeSpawner {
                log: Arc::clone(&log),
                exits: Vec::new(),
                fail: false,
            },
        );
        supervisor.reconcile(0, || false);
        assert_eq!(log.lock().unwrap().spawns, 1);
        assert_eq!(supervisor.phase(), Phase::Starting);
        supervisor.reconcile(100, || true);
        assert_eq!(supervisor.phase(), Phase::Running);

        supervisor.spawner.exits[0].store(true, Ordering::SeqCst);
        supervisor.reconcile(150, || false);
        assert_eq!(supervisor.phase(), Phase::Restarting);
        assert_eq!(log.lock().unwrap().spawns, 1);
        supervisor.reconcile(350, || true);
        assert_eq!(log.lock().unwrap().spawns, 2);
        assert_eq!(supervisor.phase(), Phase::Restarting);
        supervisor.reconcile(360, || true);
        assert_eq!(supervisor.phase(), Phase::Running);

        supervisor.request_stop();
        supervisor.reconcile(400, || true);
        assert_eq!(log.lock().unwrap().kills, 1);
        assert_eq!(supervisor.phase(), Phase::Stopped);
        let _ = config.script_path.map(fs::remove_file);
    }

    #[test]
    fn a_missing_node_binary_backs_off_without_a_tight_loop() {
        let log = Arc::new(Mutex::new(Log::default()));
        let config = host_config("missing-node");
        let mut supervisor = Supervisor::new(
            config.clone(),
            FakeSpawner {
                log: Arc::clone(&log),
                exits: Vec::new(),
                fail: true,
            },
        );
        supervisor.reconcile(0, || false);
        assert_eq!(log.lock().unwrap().spawns, 0);
        assert_eq!(supervisor.phase(), Phase::Restarting);
        supervisor.reconcile(100, || false);
        assert_eq!(supervisor.phase(), Phase::Restarting);
        supervisor.reconcile(200, || false);
        assert_eq!(supervisor.phase(), Phase::Restarting);
        let _ = config.script_path.map(fs::remove_file);
    }

    #[test]
    fn the_background_thread_does_not_spawn_in_client_mode() {
        let script = std::env::temp_dir().join("fauve-supervisor-client-mode.js");
        fs::write(&script, "process.exit(0)\n").unwrap();
        let handle = spawn_supervisor(SupervisorConfig {
            gateway_url: "http://100.64.0.8:4937".to_string(),
            fauve_mode: None,
            script_path: Some(script.to_string_lossy().to_string()),
            node_bin: "/no/such/fauve-node".to_string(),
            ..SupervisorConfig::default()
        });
        thread::sleep(Duration::from_millis(250));
        assert_eq!(handle.phase(), Phase::Remote);
        handle.stop_and_join();
        assert_eq!(handle.phase(), Phase::Stopped);
        let _ = fs::remove_file(script);
    }

    #[test]
    fn the_background_thread_stays_unavailable_without_a_script() {
        let handle = spawn_supervisor(SupervisorConfig {
            gateway_url: "http://127.0.0.1:4937".to_string(),
            fauve_mode: Some("host".to_string()),
            script_path: None,
            node_bin: "node".to_string(),
            ..SupervisorConfig::default()
        });
        thread::sleep(Duration::from_millis(150));
        assert_eq!(handle.phase(), Phase::Unavailable);
        handle.stop_and_join();
        assert_eq!(handle.phase(), Phase::Stopped);
    }

    #[test]
    fn launch_uses_the_gateway_package_as_its_working_directory() {
        let root =
            std::env::temp_dir().join(format!("fauve-supervisor-cwd-{}", std::process::id()));
        let dist = root.join("dist");
        fs::create_dir_all(&dist).unwrap();
        let script = dist.join("index.js");
        fs::write(&script, "process.exit(0)\n").unwrap();
        let config = SupervisorConfig {
            gateway_url: "http://127.0.0.1:4937".to_string(),
            fauve_mode: None,
            script_path: Some(script.to_string_lossy().to_string()),
            node_bin: "node".to_string(),
            ..SupervisorConfig::default()
        };
        let launch = config.launch().unwrap();
        assert_eq!(launch.cwd, root);
        assert_eq!(launch.args[0], "--experimental-sqlite");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_owner_controls_reach_the_child() {
        let log = Arc::new(Mutex::new(Log::default()));
        let config = host_config("controls");
        let mut supervisor = Supervisor::new(
            config.clone(),
            FakeSpawner {
                log: Arc::clone(&log),
                exits: Vec::new(),
                fail: false,
            },
        );
        supervisor.reconcile(0, || false);
        supervisor.reconcile(100, || true);
        assert_eq!(supervisor.phase(), Phase::Running);

        supervisor.control(Control::Stop);
        supervisor.reconcile(200, || true);
        assert_eq!(log.lock().unwrap().kills, 1);
        assert_eq!(supervisor.phase(), Phase::Paused);
        supervisor.reconcile(60_000, || false);
        assert_eq!(log.lock().unwrap().spawns, 1);

        supervisor.control(Control::Start);
        supervisor.reconcile(60_100, || false);
        assert_eq!(log.lock().unwrap().spawns, 2);
        supervisor.reconcile(60_200, || true);
        assert_eq!(supervisor.phase(), Phase::Running);

        supervisor.control(Control::Restart);
        supervisor.reconcile(60_300, || true);
        assert_eq!(log.lock().unwrap().kills, 2);
        supervisor.reconcile(60_301, || false);
        assert_eq!(log.lock().unwrap().spawns, 3);
        let _ = config.script_path.map(fs::remove_file);
    }

    #[test]
    fn a_held_config_waits_and_a_reconfigure_restarts_the_child() {
        let log = Arc::new(Mutex::new(Log::default()));
        let mut config = host_config("held");
        config.start_held = true;
        let mut supervisor = Supervisor::new(
            config.clone(),
            FakeSpawner {
                log: Arc::clone(&log),
                exits: Vec::new(),
                fail: false,
            },
        );
        assert_eq!(supervisor.phase(), Phase::Paused);
        supervisor.reconcile(0, || false);
        supervisor.reconcile(30_000, || false);
        assert_eq!(log.lock().unwrap().spawns, 0);

        let mut chosen = config.clone();
        chosen.start_held = false;
        chosen.extra_env = vec![("FAUVE_DATA_DIR".to_string(), "/tmp/fauve".to_string())];
        supervisor.control(Control::Reconfigure(chosen));
        supervisor.control(Control::Start);
        supervisor.reconcile(30_100, || false);
        assert_eq!(log.lock().unwrap().spawns, 1);
        assert_eq!(
            supervisor.launch.as_ref().unwrap().env,
            vec![("FAUVE_DATA_DIR".to_string(), "/tmp/fauve".to_string())]
        );
        supervisor.reconcile(30_200, || true);

        let mut other = config.clone();
        other.start_held = false;
        supervisor.control(Control::Reconfigure(other));
        supervisor.reconcile(30_300, || true);
        assert_eq!(log.lock().unwrap().kills, 1);
        supervisor.reconcile(30_301, || false);
        assert_eq!(log.lock().unwrap().spawns, 2);
        let _ = config.script_path.map(fs::remove_file);
    }

    #[test]
    fn the_log_rotates_past_its_limit() {
        let root =
            std::env::temp_dir().join(format!("fauve-supervisor-log-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let path = root.join("logs").join("gateway.log");
        let (mut out, _) = open_log(&path).unwrap();
        use std::io::Write;
        out.write_all(&vec![b'x'; (LOG_ROTATE_BYTES + 1) as usize])
            .unwrap();
        drop(out);
        let (mut out, _) = open_log(&path).unwrap();
        out.write_all(b"fresh\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "fresh\n");
        assert!(root.join("logs").join("gateway.log.1").is_file());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_real_child_gets_its_env_and_writes_to_the_log() {
        if Command::new("node").arg("--version").output().is_err() {
            return;
        }
        let root =
            std::env::temp_dir().join(format!("fauve-supervisor-real-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let script = root.join("index.js");
        fs::write(
            &script,
            "console.log(`data=${process.env.FAUVE_DATA_DIR} port=${process.env.FAUVE_PORT} parent=${process.env.FAUVE_PARENT_PID}`)\n",
        )
        .unwrap();
        let log_file = root.join("gateway.log");
        let config = SupervisorConfig {
            script_path: Some(script.to_string_lossy().to_string()),
            extra_env: vec![("FAUVE_DATA_DIR".to_string(), "/data/fauve".to_string())],
            log_file: Some(log_file.clone()),
            ..SupervisorConfig::default()
        };
        let mut child = NodeSpawner.spawn(&config.launch().unwrap()).unwrap();
        let started = Instant::now();
        while !child.exited() && started.elapsed() < Duration::from_secs(10) {
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(
            fs::read_to_string(&log_file).unwrap(),
            format!(
                "data=/data/fauve port=4937 parent={}\n",
                std::process::id()
            )
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn reconfigure_switches_between_host_and_client_modes() {
        let log = Arc::new(Mutex::new(Log::default()));
        let config = host_config("reconfigure-mode");
        let mut supervisor = Supervisor::new(
            config.clone(),
            FakeSpawner {
                log: Arc::clone(&log),
                exits: Vec::new(),
                fail: false,
            },
        );
        supervisor.reconcile(0, || false);
        supervisor.reconcile(100, || true);
        assert_eq!(supervisor.phase(), Phase::Running);

        let mut client = config.clone();
        client.fauve_mode = Some("client".to_string());
        supervisor.control(Control::Reconfigure(client));
        supervisor.reconcile(200, || true);
        assert_eq!(log.lock().unwrap().kills, 1);
        assert_eq!(supervisor.phase(), Phase::Remote);

        supervisor.control(Control::Reconfigure(config.clone()));
        assert_eq!(supervisor.phase(), Phase::Starting);
        supervisor.reconcile(300, || false);
        assert_eq!(log.lock().unwrap().spawns, 2);
        let _ = config.script_path.map(fs::remove_file);
    }

    #[cfg(unix)]
    #[test]
    fn terminate_child_sends_sigterm_before_escalating_to_sigkill() {
        if Command::new("node").arg("--version").output().is_err() {
            return;
        }
        let root =
            std::env::temp_dir().join(format!("fauve-supervisor-sigterm-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let marker = root.join("sigterm.txt");
        let ready = root.join("ready.txt");
        let script = root.join("graceful.js");
        fs::write(
            &script,
            format!(
                "const fs = require('node:fs');\nprocess.on('SIGTERM', () => {{ fs.writeFileSync({:?}, 'graceful'); process.exit(0); }});\nfs.writeFileSync({:?}, 'ready');\nsetInterval(() => {{}}, 1000);\n",
                marker, ready
            ),
        )
        .unwrap();
        let mut child = Command::new("node")
            .arg(&script)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let wait_ready = Instant::now();
        while !ready.is_file() && wait_ready.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(ready.is_file());
        terminate_child(&mut child, Duration::from_secs(2));
        assert_eq!(fs::read_to_string(&marker).unwrap(), "graceful");

        // Now verify escalation to SIGKILL when SIGTERM is ignored.
        let ready2 = root.join("ready2.txt");
        let stubborn = root.join("stubborn.js");
        fs::write(
            &stubborn,
            format!(
                "const fs = require('node:fs');\nprocess.on('SIGTERM', () => {{}});\nfs.writeFileSync({:?}, 'ready');\nsetInterval(() => {{}}, 1000);\n",
                ready2
            ),
        )
        .unwrap();
        let mut child2 = Command::new("node")
            .arg(&stubborn)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let wait_ready2 = Instant::now();
        while !ready2.is_file() && wait_ready2.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(ready2.is_file());
        terminate_child(&mut child2, Duration::from_millis(150));
        assert!(matches!(child2.try_wait(), Ok(Some(_))));
        let _ = fs::remove_dir_all(root);
    }
}
