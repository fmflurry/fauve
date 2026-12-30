pub const INITIAL_BACKOFF_MS: u64 = 200;
pub const MAX_BACKOFF_MS: u64 = 5_000;
pub const START_GRACE_MS: u64 = 15_000;
pub const STALL_GRACE_MS: u64 = 30_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Host,
    Client,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Remote,
    Starting,
    Running,
    Restarting,
    Stopped,
    Unavailable,
    Paused,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Remote => "remote",
            Self::Starting => "starting",
            Self::Running => "running",
            Self::Restarting => "restarting",
            Self::Stopped => "stopped",
            Self::Unavailable => "unavailable",
            Self::Paused => "paused",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Spawn,
    StopChild,
    Idle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ChildState {
    Absent,
    Alive {
        since_ms: u64,
        healthy_at_ms: Option<u64>,
    },
}

pub struct Machine {
    mode: Mode,
    script_ready: bool,
    phase: Phase,
    backoff_ms: u64,
    next_spawn_at: Option<u64>,
    child: ChildState,
    stop_requested: bool,
    restarts: u32,
    held: bool,
    restart_pending: bool,
}

impl Machine {
    pub fn new(mode: Mode, script_ready: bool) -> Self {
        let phase = match mode {
            Mode::Client => Phase::Remote,
            Mode::Host if script_ready => Phase::Starting,
            Mode::Host => Phase::Unavailable,
        };
        Self {
            mode,
            script_ready,
            phase,
            backoff_ms: INITIAL_BACKOFF_MS,
            next_spawn_at: None,
            child: ChildState::Absent,
            stop_requested: false,
            restarts: 0,
            held: false,
            restart_pending: false,
        }
    }

    pub fn held(mode: Mode, script_ready: bool) -> Self {
        let mut machine = Self::new(mode, script_ready);
        if mode == Mode::Host {
            machine.hold();
        }
        machine
    }

    pub fn is_held(&self) -> bool {
        self.held
    }

    pub fn hold(&mut self) {
        self.held = true;
        self.restart_pending = false;
        self.next_spawn_at = None;
        if !self.child_alive() && self.mode == Mode::Host {
            self.phase = Phase::Paused;
        }
    }

    pub fn release(&mut self) {
        if !self.held {
            return;
        }
        self.held = false;
        self.fresh_start();
    }

    pub fn restart(&mut self) {
        self.held = false;
        if self.child_alive() {
            self.restart_pending = true;
        } else {
            self.fresh_start();
        }
    }

    pub fn set_script_ready(&mut self, ready: bool) {
        self.script_ready = ready;
        if !ready && !self.child_alive() && !self.held && self.mode == Mode::Host {
            self.phase = Phase::Unavailable;
        }
    }

    pub fn set_mode(&mut self, mode: Mode, script_ready: bool) {
        let changed = self.mode != mode;
        self.mode = mode;
        self.script_ready = script_ready;
        if mode == Mode::Client {
            self.held = false;
            self.restart_pending = false;
            self.next_spawn_at = None;
            self.backoff_ms = INITIAL_BACKOFF_MS;
            self.restarts = 0;
            if !self.child_alive() {
                self.phase = Phase::Remote;
            }
            return;
        }
        if changed {
            self.backoff_ms = INITIAL_BACKOFF_MS;
            self.restarts = 0;
            self.next_spawn_at = None;
        }
        if !self.child_alive() && !self.held {
            self.phase = if script_ready {
                Phase::Starting
            } else {
                Phase::Unavailable
            };
        }
    }

    fn fresh_start(&mut self) {
        self.restart_pending = false;
        self.backoff_ms = INITIAL_BACKOFF_MS;
        self.restarts = 0;
        self.next_spawn_at = None;
        if self.mode == Mode::Host && !self.child_alive() {
            self.phase = if self.script_ready {
                Phase::Starting
            } else {
                Phase::Unavailable
            };
        }
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    pub fn backoff_ms(&self) -> u64 {
        self.backoff_ms
    }

    pub fn next_spawn_at(&self) -> Option<u64> {
        self.next_spawn_at
    }

    pub fn request_stop(&mut self) {
        self.stop_requested = true;
    }

    pub fn observe_started(&mut self, now_ms: u64) {
        self.child = ChildState::Alive {
            since_ms: now_ms,
            healthy_at_ms: None,
        };
        self.phase = self.live_phase();
    }

    pub fn observe_spawn_failed(&mut self, now_ms: u64) {
        self.fail(now_ms);
    }

    pub fn observe_child_gone(&mut self, now_ms: u64) {
        self.child = ChildState::Absent;
        if self.stop_requested {
            self.phase = Phase::Stopped;
            self.next_spawn_at = None;
            return;
        }
        if self.mode == Mode::Client {
            self.phase = Phase::Remote;
            self.next_spawn_at = None;
            return;
        }
        if self.held {
            self.phase = Phase::Paused;
            self.next_spawn_at = None;
            return;
        }
        if self.restart_pending {
            self.restart_pending = false;
            self.backoff_ms = INITIAL_BACKOFF_MS;
            self.next_spawn_at = None;
            self.restarts = self.restarts.saturating_add(1);
            self.phase = Phase::Restarting;
            return;
        }
        if !self.script_ready {
            self.phase = Phase::Unavailable;
            self.next_spawn_at = None;
            return;
        }
        self.fail(now_ms);
    }

    pub fn tick(&mut self, now_ms: u64, healthy: bool, exited: bool) -> Action {
        if self.stop_requested {
            if self.child_alive() && !exited {
                return Action::StopChild;
            }
            self.child = ChildState::Absent;
            self.phase = Phase::Stopped;
            self.next_spawn_at = None;
            return Action::Idle;
        }

        if self.mode == Mode::Client {
            if self.child_alive() && !exited {
                return Action::StopChild;
            }
            self.child = ChildState::Absent;
            self.phase = Phase::Remote;
            self.next_spawn_at = None;
            return Action::Idle;
        }

        if self.held || self.restart_pending {
            if self.child_alive() && !exited {
                return Action::StopChild;
            }
            if self.child_alive() {
                self.observe_child_gone(now_ms);
                if self.held {
                    return Action::Idle;
                }
            } else if self.held {
                self.phase = Phase::Paused;
                return Action::Idle;
            }
        }

        if let ChildState::Alive {
            since_ms,
            healthy_at_ms,
        } = self.child
        {
            if exited {
                self.fail(now_ms);
                return Action::Idle;
            }
            if healthy {
                self.child = ChildState::Alive {
                    since_ms,
                    healthy_at_ms: Some(now_ms),
                };
                self.phase = Phase::Running;
                self.backoff_ms = INITIAL_BACKOFF_MS;
                self.restarts = 0;
                self.next_spawn_at = None;
                return Action::Idle;
            }
            let (from_ms, grace_ms) = match healthy_at_ms {
                Some(at) => (at, STALL_GRACE_MS),
                None => (since_ms, START_GRACE_MS),
            };
            if now_ms.saturating_sub(from_ms) >= grace_ms {
                return Action::StopChild;
            }
            if healthy_at_ms.is_none() {
                self.phase = self.live_phase();
            }
            return Action::Idle;
        }

        if !self.script_ready {
            self.phase = Phase::Unavailable;
            return Action::Idle;
        }

        if let Some(at) = self.next_spawn_at {
            if now_ms < at {
                self.phase = Phase::Restarting;
                return Action::Idle;
            }
        }

        self.phase = self.live_phase();
        self.next_spawn_at = None;
        Action::Spawn
    }

    fn child_alive(&self) -> bool {
        matches!(self.child, ChildState::Alive { .. })
    }

    fn live_phase(&self) -> Phase {
        if self.restarts == 0 {
            Phase::Starting
        } else {
            Phase::Restarting
        }
    }

    fn fail(&mut self, now_ms: u64) {
        self.child = ChildState::Absent;
        self.phase = Phase::Restarting;
        self.next_spawn_at = Some(now_ms.saturating_add(self.backoff_ms));
        self.backoff_ms = self.backoff_ms.saturating_mul(2).min(MAX_BACKOFF_MS);
        self.restarts = self.restarts.saturating_add(1);
    }
}

pub fn resolve_mode(gateway_url: &str, fauve_mode: Option<&str>) -> Mode {
    let forced_client = fauve_mode
        .map(|value| value.trim().eq_ignore_ascii_case("client"))
        .unwrap_or(false);
    if forced_client {
        return Mode::Client;
    }
    match crate::probe::gateway_endpoint(gateway_url) {
        Some((host, _)) if crate::probe::is_loopback_host(&host) => Mode::Host,
        _ => Mode::Client,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_mode_stays_remote_and_does_not_spawn() {
        let mut machine = Machine::new(Mode::Client, true);
        assert_eq!(machine.tick(0, false, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Remote);
        assert_eq!(machine.tick(10_000, true, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Remote);
    }

    #[test]
    fn a_missing_script_is_unavailable() {
        let mut machine = Machine::new(Mode::Host, false);
        assert_eq!(machine.phase(), Phase::Unavailable);
        assert_eq!(machine.tick(0, false, false), Action::Idle);
        assert_eq!(machine.tick(60_000, false, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Unavailable);
    }

    #[test]
    fn a_healthy_child_becomes_running() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.phase(), Phase::Starting);
        assert_eq!(machine.tick(1_000, false, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Starting);
        assert_eq!(machine.tick(1_200, true, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Running);
        assert_eq!(machine.backoff_ms(), INITIAL_BACKOFF_MS);
    }

    #[test]
    fn a_child_never_healthy_is_stopped_after_the_start_grace() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(START_GRACE_MS - 1, false, false), Action::Idle);
        assert_eq!(
            machine.tick(START_GRACE_MS, false, false),
            Action::StopChild
        );
        machine.observe_child_gone(START_GRACE_MS);
        assert_eq!(machine.phase(), Phase::Restarting);
        assert_eq!(
            machine.next_spawn_at(),
            Some(START_GRACE_MS + INITIAL_BACKOFF_MS)
        );
    }

    #[test]
    fn a_running_child_survives_a_stall_shorter_than_the_stall_grace() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(1_000, true, false), Action::Idle);
        assert_eq!(
            machine.tick(1_000 + STALL_GRACE_MS - 1, false, false),
            Action::Idle
        );
        assert_eq!(machine.phase(), Phase::Running);
        assert_eq!(
            machine.tick(1_000 + STALL_GRACE_MS, false, false),
            Action::StopChild
        );
    }

    #[test]
    fn a_healthy_probe_restarts_the_stall_clock() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(1_000, true, false), Action::Idle);
        assert_eq!(machine.tick(20_000, false, false), Action::Idle);
        assert_eq!(machine.tick(25_000, true, false), Action::Idle);
        assert_eq!(
            machine.tick(25_000 + STALL_GRACE_MS - 1, false, false),
            Action::Idle
        );
        assert_eq!(
            machine.tick(25_000 + STALL_GRACE_MS, false, false),
            Action::StopChild
        );
    }

    #[test]
    fn crashes_wait_with_capped_backoff() {
        let mut machine = Machine::new(Mode::Host, true);
        let mut now = 0;
        assert_eq!(machine.tick(now, false, false), Action::Spawn);
        machine.observe_started(now);
        let mut expected_wait = INITIAL_BACKOFF_MS;
        for _ in 0..8 {
            now += 10;
            assert_eq!(machine.tick(now, false, true), Action::Idle);
            assert_eq!(machine.phase(), Phase::Restarting);
            assert_eq!(machine.next_spawn_at(), Some(now + expected_wait));
            let scheduled = now + expected_wait;
            assert_eq!(machine.tick(scheduled - 1, false, false), Action::Idle);
            assert_eq!(machine.tick(scheduled, false, false), Action::Spawn);
            machine.observe_started(scheduled);
            now = scheduled;
            expected_wait = expected_wait.saturating_mul(2).min(MAX_BACKOFF_MS);
            assert_eq!(machine.backoff_ms(), expected_wait);
        }
        assert_eq!(machine.backoff_ms(), MAX_BACKOFF_MS);
    }

    #[test]
    fn a_healthy_restart_resets_backoff() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(10, false, true), Action::Idle);
        assert_eq!(machine.tick(210, false, false), Action::Spawn);
        machine.observe_started(210);
        assert_eq!(machine.tick(300, true, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Running);
        assert_eq!(machine.backoff_ms(), INITIAL_BACKOFF_MS);
    }

    #[test]
    fn quit_stops_the_child_and_does_not_spawn_again() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        machine.request_stop();
        assert_eq!(machine.tick(50, true, false), Action::StopChild);
        machine.observe_child_gone(50);
        assert_eq!(machine.phase(), Phase::Stopped);
        assert_eq!(machine.tick(10_000, false, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Stopped);
    }

    #[test]
    fn the_owner_stops_and_starts_the_gateway() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(100, true, false), Action::Idle);
        machine.hold();
        assert_eq!(machine.tick(200, true, false), Action::StopChild);
        machine.observe_child_gone(200);
        assert_eq!(machine.phase(), Phase::Paused);
        assert_eq!(machine.tick(60_000, false, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Paused);
        machine.release();
        assert_eq!(machine.phase(), Phase::Starting);
        assert_eq!(machine.tick(60_100, false, false), Action::Spawn);
        assert_eq!(machine.backoff_ms(), INITIAL_BACKOFF_MS);
    }

    #[test]
    fn a_held_first_launch_waits_for_the_owner() {
        let mut machine = Machine::held(Mode::Host, true);
        assert_eq!(machine.phase(), Phase::Paused);
        assert_eq!(machine.tick(0, false, false), Action::Idle);
        assert_eq!(machine.tick(30_000, false, false), Action::Idle);
        machine.release();
        assert_eq!(machine.tick(30_001, false, false), Action::Spawn);
    }

    #[test]
    fn a_client_is_never_held() {
        let machine = Machine::held(Mode::Client, true);
        assert_eq!(machine.phase(), Phase::Remote);
        assert!(!machine.is_held());
    }

    #[test]
    fn a_restart_stops_the_child_and_starts_one_at_once() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(100, true, false), Action::Idle);
        machine.restart();
        assert_eq!(machine.tick(200, true, false), Action::StopChild);
        machine.observe_child_gone(200);
        assert_eq!(machine.phase(), Phase::Restarting);
        assert_eq!(machine.next_spawn_at(), None);
        assert_eq!(machine.tick(201, false, false), Action::Spawn);
        machine.observe_started(201);
        assert_eq!(machine.tick(300, true, false), Action::Idle);
        assert_eq!(machine.phase(), Phase::Running);
    }

    #[test]
    fn a_restart_while_held_or_backing_off_starts_now() {
        let mut machine = Machine::held(Mode::Host, true);
        machine.restart();
        assert!(!machine.is_held());
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        assert_eq!(machine.tick(10, false, true), Action::Idle);
        assert!(machine.next_spawn_at().is_some());
        machine.restart();
        assert_eq!(machine.tick(11, false, false), Action::Spawn);
    }

    #[test]
    fn a_quit_wins_over_a_hold() {
        let mut machine = Machine::new(Mode::Host, true);
        assert_eq!(machine.tick(0, false, false), Action::Spawn);
        machine.observe_started(0);
        machine.hold();
        machine.request_stop();
        assert_eq!(machine.tick(50, true, false), Action::StopChild);
        machine.observe_child_gone(50);
        assert_eq!(machine.phase(), Phase::Stopped);
    }

    #[test]
    fn the_gateway_url_picks_the_mode() {
        assert_eq!(resolve_mode("http://127.0.0.1:4937", None), Mode::Host);
        assert_eq!(
            resolve_mode("http://localhost:4937", Some("host")),
            Mode::Host
        );
        assert_eq!(resolve_mode("http://[::1]:4937", None), Mode::Host);
        assert_eq!(
            resolve_mode("http://100.64.0.2:4937", Some("host")),
            Mode::Client
        );
        assert_eq!(
            resolve_mode("http://127.0.0.1:4937", Some("client")),
            Mode::Client
        );
        assert_eq!(resolve_mode("not a url", Some("host")), Mode::Client);
    }
}
