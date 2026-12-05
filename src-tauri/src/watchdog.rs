use crate::commands::AppState;
use crate::models::{
    LaunchRequest, WatchedSessionView, WatchdogConfig, WatchdogLogEntry, WatchdogStatusSnapshot,
};
use crate::win32::RobloxProcessProbe;
use chrono::Utc;
use regex::Regex;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime};

const MAX_LOG_ENTRIES: usize = 80;
const STARTUP_GRACE_SECS: u64 = 60;
const BOOTSTRAPPER_EXTRA_GRACE_SECS: u64 = 120;
const CRASH_CONFIRM_TICKS: u32 = 2;
const HOME_APP_CONFIRM_SECS: u64 = 10;
const STABLE_RETRY_RESET_SECS: u64 = 600;
const LOG_PRE_LAUNCH_SKEW_SECS: u64 = 3;
const LOG_MAX_POST_LAUNCH_SECS: u64 = 120;
const LOG_HEADER_SCAN_BYTES: usize = 65_536;
const MAX_LOG_DELTA_BYTES: u64 = 262_144;
const MAX_RETIRED_LOGS: usize = 256;

#[derive(Debug, Clone)]
pub struct WatchedSession {
    pub account_id: String,
    pub username: String,
    pub user_id: i64,
    pub browser_tracker_id: String,
    pub place_id: Option<i64>,
    pub job_id: Option<String>,
    pub vip_link: Option<String>,
    pub follow_username: Option<String>,
    pub shuffle_server: bool,
    pub shuffle_lowest: bool,
    pub status: String,
    pub paused: bool,
    pub retries_used: u32,
    pub pid: Option<u32>,
    pub log_path: Option<PathBuf>,
    pub log_offset: u64,
    pub launched_at: Instant,
    pub launched_at_sys: SystemTime,
    pub launched_at_iso: String,
    pub disconnected_since: Option<Instant>,
    pub last_relaunch_at: Option<Instant>,
    pub last_event: String,
    // Internal state for false-positive prevention & generation fencing
    generation: u64,
    pid_created_at: Option<SystemTime>,
    ever_bound_process: bool,
    missing_process_ticks: u32,
    preexisting_pids: HashSet<u32>,
    log_identity_verified: bool,
    log_saw_shutdown: bool,
    connected_since: Option<Instant>,
    home_app_since: Option<Instant>,
    disconnected_reason: Option<String>,
}

pub struct WatchdogManager {
    sessions: HashMap<String, WatchedSession>,
    logs: VecDeque<WatchdogLogEntry>,
    log_file: Option<PathBuf>,
    retired_logs: HashSet<PathBuf>,
    next_generation: u64,
}

#[derive(Debug, Clone)]
struct LogDiscoveryTarget {
    account_id: String,
    generation: u64,
    browser_tracker_id: String,
    user_id: i64,
    launched_at_sys: SystemTime,
}

#[derive(Debug, Clone)]
struct AttachedLogTarget {
    account_id: String,
    generation: u64,
    log_path: PathBuf,
    log_offset: u64,
}

struct TickIoPlan {
    discovery_targets: Vec<LogDiscoveryTarget>,
    attached_logs: Vec<AttachedLogTarget>,
    claimed_logs: HashSet<PathBuf>,
    retired_logs: HashSet<PathBuf>,
}

#[derive(Debug, Clone)]
struct DiscoveredLog {
    generation: u64,
    path: PathBuf,
    identity_verified: bool,
}

#[derive(Debug, Clone)]
struct LogDeltaResult {
    generation: u64,
    path: PathBuf,
    new_offset: u64,
    text: String,
}

#[derive(Debug, Default)]
struct TickInputs {
    probes: Vec<RobloxProcessProbe>,
    bootstrapper_running: bool,
    discovered_logs: HashMap<String, DiscoveredLog>,
    log_deltas: HashMap<String, LogDeltaResult>,
}

#[derive(Debug, Clone)]
struct RelaunchPlan {
    account_id: String,
    username: String,
    browser_tracker_id: String,
    pid_to_close: Option<u32>,
    pid_created_at: Option<SystemTime>,
    request: LaunchRequest,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum LogEvent {
    Connected,
    JoiningOrTeleporting,
    Disconnected(String),
    ReturnedToHomeApp,
    Shutdown,
    Ignore,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct LogIdentities {
    pub tracker_ids: Vec<String>,
    pub user_ids: Vec<i64>,
}

impl LogIdentities {
    fn matches_session(&self, browser_tracker_id: &str, user_id: i64) -> bool {
        let tracker_match = !browser_tracker_id.is_empty()
            && self.tracker_ids.iter().any(|t| t == browser_tracker_id);
        let user_match = user_id > 0 && self.user_ids.contains(&user_id);
        tracker_match || user_match
    }

    fn conflicts_with_session(&self, browser_tracker_id: &str, user_id: i64) -> bool {
        if self.matches_session(browser_tracker_id, user_id) {
            return false;
        }
        let tracker_conflict = !browser_tracker_id.is_empty()
            && !self.tracker_ids.is_empty()
            && !self.tracker_ids.iter().any(|t| t == browser_tracker_id);
        let user_conflict =
            user_id > 0 && !self.user_ids.is_empty() && !self.user_ids.contains(&user_id);
        tracker_conflict || user_conflict
    }
}

impl WatchdogManager {
    pub fn with_log_dir(logs_dir: &Path) -> Self {
        let log_file = logs_dir.join("watchdog.log");
        Self {
            sessions: HashMap::new(),
            logs: VecDeque::with_capacity(MAX_LOG_ENTRIES),
            log_file: Some(log_file),
            retired_logs: HashSet::new(),
            next_generation: 1,
        }
    }

    #[cfg(test)]
    fn new_in_memory() -> Self {
        Self {
            sessions: HashMap::new(),
            logs: VecDeque::with_capacity(MAX_LOG_ENTRIES),
            log_file: None,
            retired_logs: HashSet::new(),
            next_generation: 1,
        }
    }

    fn retire_log(&mut self, path: PathBuf) {
        if self.retired_logs.len() >= MAX_RETIRED_LOGS {
            self.retired_logs.retain(|p| p.exists());
            if self.retired_logs.len() >= MAX_RETIRED_LOGS {
                self.retired_logs.clear();
            }
        }
        self.retired_logs.insert(path);
    }

    pub fn push_log(&mut self, level: &str, username: &str, message: impl Into<String>) {
        let msg = message.into();
        let now = Utc::now();
        if self.logs.len() >= MAX_LOG_ENTRIES {
            self.logs.pop_front();
        }
        if let Some(ref path) = self.log_file {
            if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(
                    f,
                    "[{}] [{}] [{}] {}",
                    now.format("%Y-%m-%d %H:%M:%S UTC"),
                    level.to_uppercase(),
                    username,
                    msg
                );
            }
        }
        self.logs.push_back(WatchdogLogEntry {
            timestamp: now.format("%H:%M:%S").to_string(),
            level: level.to_string(),
            username: username.to_string(),
            message: msg,
        });
    }

    pub fn register_launch(
        &mut self,
        account_id: String,
        username: String,
        user_id: i64,
        browser_tracker_id: String,
        req: &LaunchRequest,
        is_watchdog_relaunch: bool,
    ) {
        let now = Instant::now();
        let now_sys = SystemTime::now();
        let cutoff = now_sys
            .checked_sub(Duration::from_secs(LOG_PRE_LAUNCH_SKEW_SECS))
            .unwrap_or(SystemTime::UNIX_EPOCH);

        #[cfg(not(test))]
        let preexisting_pids = crate::win32::current_preexisting_roblox_pids(cutoff);
        #[cfg(test)]
        let preexisting_pids = {
            let _ = cutoff;
            HashSet::new()
        };

        self.register_launch_at(
            account_id,
            username,
            user_id,
            browser_tracker_id,
            req,
            is_watchdog_relaunch,
            now,
            now_sys,
            preexisting_pids,
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn register_launch_at(
        &mut self,
        account_id: String,
        username: String,
        user_id: i64,
        browser_tracker_id: String,
        req: &LaunchRequest,
        is_watchdog_relaunch: bool,
        now: Instant,
        now_sys: SystemTime,
        mut preexisting_pids: HashSet<u32>,
    ) {
        // Always include PIDs already bound to OTHER active sessions so a newly-launched
        // session cannot steal another account's process even if launched within 3 seconds.
        for (other_id, other_session) in &self.sessions {
            if other_id != &account_id {
                if let Some(pid) = other_session.pid {
                    preexisting_pids.insert(pid);
                }
            }
        }
        let (existing_retries, prev_log) = match self.sessions.get(&account_id) {
            Some(s) => (
                if is_watchdog_relaunch {
                    s.retries_used
                } else {
                    0
                },
                s.log_path.clone(),
            ),
            None => (0, None),
        };

        // Never allow the new launch to re-bind the previous run's stale log file!
        if let Some(old_log) = prev_log {
            self.retire_log(old_log);
        }

        let generation = self.next_generation;
        self.next_generation = self.next_generation.wrapping_add(1);

        let session = WatchedSession {
            account_id: account_id.clone(),
            username: username.clone(),
            user_id,
            browser_tracker_id,
            place_id: req.place_id,
            job_id: req.job_id.clone(),
            vip_link: req.vip_link.clone(),
            follow_username: req.follow_username.clone(),
            shuffle_server: req.shuffle_server,
            shuffle_lowest: req.shuffle_lowest,
            status: "Starting".to_string(),
            paused: false,
            retries_used: existing_retries,
            pid: None,
            log_path: None,
            log_offset: 0,
            launched_at: now,
            launched_at_sys: now_sys,
            launched_at_iso: Utc::now().to_rfc3339(),
            disconnected_since: None,
            last_relaunch_at: if is_watchdog_relaunch {
                Some(now)
            } else {
                None
            },
            last_event: if is_watchdog_relaunch {
                format!("Watchdog relaunch attempt #{existing_retries}")
            } else {
                "Launched and enrolled in Watchdog".to_string()
            },
            generation,
            pid_created_at: None,
            ever_bound_process: false,
            missing_process_ticks: 0,
            preexisting_pids,
            log_identity_verified: false,
            log_saw_shutdown: false,
            connected_since: None,
            home_app_since: None,
            disconnected_reason: None,
        };

        self.sessions.insert(account_id, session);
        if !is_watchdog_relaunch {
            self.push_log("info", &username, "Enrolled in Auto-Rejoin Watchdog");
        }
    }

    pub fn set_paused(&mut self, account_id: &str, paused: bool) {
        if let Some(s) = self.sessions.get_mut(account_id) {
            s.paused = paused;
            s.status = if paused {
                "Paused".to_string()
            } else {
                "Connected".to_string()
            };
            if !paused {
                s.disconnected_since = None;
                s.disconnected_reason = None;
                s.home_app_since = None;
                s.missing_process_ticks = 0;
                s.connected_since = Some(Instant::now());
            }
            s.last_event = if paused {
                "Paused by user".to_string()
            } else {
                "Resumed monitoring".to_string()
            };
            let u = s.username.clone();
            self.push_log(
                "info",
                &u,
                if paused {
                    "Watchdog paused"
                } else {
                    "Watchdog resumed"
                },
            );
        }
    }

    pub fn unwatch(&mut self, account_id: &str) {
        if let Some(s) = self.sessions.remove(account_id) {
            if let Some(p) = s.log_path {
                self.retire_log(p);
            }
            self.push_log("info", &s.username, "Removed from Watchdog");
        }
    }

    pub fn clear_all(&mut self) {
        let old_paths: Vec<PathBuf> = self
            .sessions
            .values()
            .filter_map(|s| s.log_path.clone())
            .collect();
        for p in old_paths {
            self.retire_log(p);
        }
        self.sessions.clear();
        self.push_log("info", "System", "Cleared all watched sessions");
    }

    pub fn build_rejoin_request(&self, account_id: &str) -> Option<(String, LaunchRequest)> {
        let s = self.sessions.get(account_id)?;
        Some((
            s.username.clone(),
            LaunchRequest {
                account_ids: vec![s.account_id.clone()],
                place_id: s.place_id,
                job_id: s.job_id.clone(),
                vip_link: s.vip_link.clone(),
                follow_username: s.follow_username.clone(),
                shuffle_server: s.shuffle_server,
                shuffle_lowest: s.shuffle_lowest,
            },
        ))
    }

    pub fn snapshot(&self, enabled: bool, max_retries: u32) -> WatchdogStatusSnapshot {
        let mut sessions: Vec<WatchedSessionView> = self
            .sessions
            .values()
            .map(|s| WatchedSessionView {
                account_id: s.account_id.clone(),
                username: s.username.clone(),
                browser_tracker_id: s.browser_tracker_id.clone(),
                place_id: s.place_id,
                job_id: s.job_id.clone(),
                vip_link: s.vip_link.clone(),
                follow_username: s.follow_username.clone(),
                status: s.status.clone(),
                paused: s.paused,
                retries_used: s.retries_used,
                max_retries,
                pid: s.pid,
                log_file: s
                    .log_path
                    .as_ref()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().to_string()),
                last_event: s.last_event.clone(),
                launched_at: s.launched_at_iso.clone(),
            })
            .collect();
        sessions.sort_by(|a, b| a.username.cmp(&b.username));

        WatchdogStatusSnapshot {
            enabled,
            sessions,
            logs: self.logs.iter().rev().cloned().collect(),
        }
    }

    /// Build a lightweight plan of active sessions needing OS/log I/O.
    /// Returns `None` if zero active sessions need monitoring (skips vault & OS work entirely).
    fn prepare_tick_plan(&self) -> Option<TickIoPlan> {
        let mut has_active = false;
        let mut discovery_targets = Vec::new();
        let mut attached_logs = Vec::new();
        let mut claimed_logs = HashSet::new();

        for s in self.sessions.values() {
            if let Some(ref p) = s.log_path {
                claimed_logs.insert(p.clone());
            }
            if is_session_inactive(s) {
                continue;
            }
            has_active = true;
            match &s.log_path {
                Some(path) => attached_logs.push(AttachedLogTarget {
                    account_id: s.account_id.clone(),
                    generation: s.generation,
                    log_path: path.clone(),
                    log_offset: s.log_offset,
                }),
                None => discovery_targets.push(LogDiscoveryTarget {
                    account_id: s.account_id.clone(),
                    generation: s.generation,
                    browser_tracker_id: s.browser_tracker_id.clone(),
                    user_id: s.user_id,
                    launched_at_sys: s.launched_at_sys,
                }),
            }
        }

        if !has_active {
            return None;
        }

        // Deterministic oldest-launch-first order for log discovery
        discovery_targets.sort_by_key(|t| t.launched_at_sys);

        Some(TickIoPlan {
            discovery_targets,
            attached_logs,
            claimed_logs,
            retired_logs: self.retired_logs.clone(),
        })
    }

    /// Pure in-memory Watchdog state machine step (deterministically testable without OS/disk I/O).
    fn evaluate_tick(
        &mut self,
        cfg: &WatchdogConfig,
        inputs: TickInputs,
        now: Instant,
    ) -> Vec<RelaunchPlan> {
        let mut pending_logs: Vec<(&'static str, String, String)> = Vec::new();
        let mut to_relaunch: Vec<RelaunchPlan> = Vec::new();

        // Collect active session IDs sorted by oldest launch first for deterministic binding.
        let mut active_ids: Vec<String> = self
            .sessions
            .values()
            .filter(|s| !is_session_inactive(s))
            .map(|s| s.account_id.clone())
            .collect();
        active_ids.sort_by(|a, b| {
            let sa = &self.sessions[a];
            let sb = &self.sessions[b];
            sa.launched_at
                .cmp(&sb.launched_at)
                .then_with(|| sa.account_id.cmp(&sb.account_id))
        });

        // 1. Apply newly discovered logs (with generation fencing & uniqueness checks)
        let mut all_claimed_logs: HashSet<PathBuf> = self
            .sessions
            .values()
            .filter_map(|s| s.log_path.clone())
            .collect();

        for acc_id in &active_ids {
            if let Some(disc) = inputs.discovered_logs.get(acc_id) {
                if self.retired_logs.contains(&disc.path) || all_claimed_logs.contains(&disc.path) {
                    continue;
                }
                if let Some(s) = self.sessions.get_mut(acc_id) {
                    if s.generation == disc.generation && s.log_path.is_none() {
                        s.log_path = Some(disc.path.clone());
                        s.log_offset = 0;
                        s.log_identity_verified = disc.identity_verified;
                        s.log_saw_shutdown = false;
                        all_claimed_logs.insert(disc.path.clone());
                    }
                }
            }
        }

        // 2. Apply incremental Roblox log deltas
        for acc_id in &active_ids {
            let Some(delta) = inputs.log_deltas.get(acc_id) else {
                continue;
            };
            let Some(session) = self.sessions.get_mut(acc_id) else {
                continue;
            };
            if session.generation != delta.generation
                || session.log_path.as_ref() != Some(&delta.path)
            {
                continue;
            }

            // If this log was bound via single-session time fallback, verify its identity as
            // soon as Roblox writes suggestedbrowserTrackerId / GameJoinLoadTime userid.
            if !session.log_identity_verified {
                let ids = extract_log_identities(&delta.text);
                if ids.matches_session(&session.browser_tracker_id, session.user_id) {
                    session.log_identity_verified = true;
                } else if ids.conflicts_with_session(&session.browser_tracker_id, session.user_id) {
                    // Wrong account's log — unbind safely and do not act on its lines.
                    session.log_path = None;
                    session.log_offset = 0;
                    session.log_identity_verified = false;
                    session.log_saw_shutdown = false;
                    session.disconnected_since = None;
                    session.disconnected_reason = None;
                    session.home_app_since = None;
                    continue;
                }
            }

            session.log_offset = delta.new_offset;

            // Process lines chronologically; a later Connected event in the same chunk
            // supersedes an earlier Disconnect / HomeApp transition (e.g. fast in-game teleport).
            let mut chunk_connected = false;
            let mut chunk_disconnected: Option<String> = None;
            let mut chunk_home_app = false;

            for line in delta.text.lines() {
                match classify_roblox_log_line(line) {
                    LogEvent::Connected => {
                        chunk_connected = true;
                        chunk_disconnected = None;
                        chunk_home_app = false;
                        session.log_saw_shutdown = false;
                    }
                    LogEvent::JoiningOrTeleporting => {
                        chunk_home_app = false;
                        session.home_app_since = None;
                    }
                    LogEvent::Disconnected(reason) => {
                        chunk_connected = false;
                        chunk_disconnected = Some(reason);
                    }
                    LogEvent::ReturnedToHomeApp => {
                        chunk_home_app = true;
                    }
                    LogEvent::Shutdown => {
                        session.log_saw_shutdown = true;
                        chunk_home_app = false;
                    }
                    LogEvent::Ignore => {}
                }
            }

            if chunk_connected {
                if session.status != "Connected" {
                    pending_logs.push((
                        "success",
                        session.username.clone(),
                        "Connected to Roblox game server".to_string(),
                    ));
                    session.connected_since = Some(now);
                }
                session.status = "Connected".to_string();
                session.disconnected_since = None;
                session.disconnected_reason = None;
                session.home_app_since = None;
                session.last_event = "Connected to server".to_string();
            } else if let Some(reason) = chunk_disconnected {
                if session.disconnected_since.is_none() {
                    session.disconnected_since = Some(now);
                    session.disconnected_reason = Some(reason.clone());
                    session.status = "Disconnected".to_string();
                    session.connected_since = None;
                    session.last_event = format!("Disconnected: {reason}");
                    pending_logs.push((
                        "warn",
                        session.username.clone(),
                        format!("Disconnect detected in Roblox log: {reason}"),
                    ));
                }
            }

            if chunk_home_app && !session.log_saw_shutdown {
                if session.home_app_since.is_none() {
                    session.home_app_since = Some(now);
                }
            } else if chunk_connected {
                session.home_app_since = None;
            }
        }

        // 3. Deterministic 2-pass process binding across all active sessions
        let matched_probes = bind_processes_to_sessions(&self.sessions, &active_ids, &inputs.probes);
        let claimed_pids: HashSet<u32> = matched_probes
            .values()
            .map(|idx| inputs.probes[*idx].instance.pid)
            .collect();

        // Count how many unclaimed Roblox processes exist that do NOT explicitly belong to another account
        let other_trackers: HashSet<&str> = self
            .sessions
            .values()
            .filter(|s| !s.browser_tracker_id.is_empty())
            .map(|s| s.browser_tracker_id.as_str())
            .collect();
        let has_unclaimed_anonymous_roblox = inputs.probes.iter().any(|p| {
            !claimed_pids.contains(&p.instance.pid)
                && p.instance
                    .tracker_id
                    .as_deref()
                    .map(|t| !other_trackers.contains(t))
                    .unwrap_or(true)
        });

        // 4. Evaluate liveness, stability, disconnect/home-app timers, and trigger rejoins
        for acc_id in &active_ids {
            let Some(session) = self.sessions.get_mut(acc_id) else {
                continue;
            };

            let effective_grace_secs =
                if !session.ever_bound_process && inputs.bootstrapper_running {
                    BOOTSTRAPPER_EXTRA_GRACE_SECS
                } else {
                    STARTUP_GRACE_SECS
                };
            let in_grace = now.duration_since(session.launched_at)
                < Duration::from_secs(effective_grace_secs);

            let mut trigger_reason: Option<String> = None;

            if let Some(&probe_idx) = matched_probes.get(acc_id) {
                let probe = &inputs.probes[probe_idx];
                session.pid = Some(probe.instance.pid);
                session.pid_created_at = probe.created_at;
                session.ever_bound_process = true;
                session.missing_process_ticks = 0;

                if session.status == "Starting" && !in_grace {
                    session.status = "Connected".to_string();
                    session.connected_since.get_or_insert(now);
                    session.last_event = format!("Running (PID {})", probe.instance.pid);
                }
            } else {
                // Safety guard: never falsely declare a crash if an attached live game log confirms
                // we are connected (no shutdown, no disconnect) AND an unclaimed Roblox process is running.
                let log_confirms_alive = session.log_path.is_some()
                    && session.status == "Connected"
                    && !session.log_saw_shutdown
                    && session.disconnected_since.is_none()
                    && has_unclaimed_anonymous_roblox;

                if log_confirms_alive {
                    session.missing_process_ticks = 0;
                } else {
                    // Only clear cached PID once it is definitely absent from the OS process list
                    if let Some(old_pid) = session.pid {
                        if !inputs.probes.iter().any(|p| p.instance.pid == old_pid) {
                            session.pid = None;
                            session.pid_created_at = None;
                        }
                    }

                    if !in_grace {
                        session.missing_process_ticks =
                            session.missing_process_ticks.saturating_add(1);
                        if cfg.relaunch_on_crash
                            && session.missing_process_ticks >= CRASH_CONFIRM_TICKS
                        {
                            session.status = "Crashed".to_string();
                            session.connected_since = None;
                            session.last_event = "Roblox process closed unexpectedly".to_string();
                            trigger_reason = Some("Process crash / unexpected exit".to_string());
                        }
                    }
                }
            }

            // Reset retry budget after sustained healthy connected gameplay
            if session.status == "Connected"
                && session.disconnected_since.is_none()
                && session.retries_used > 0
                && session
                    .connected_since
                    .map(|t| {
                        now.duration_since(t) >= Duration::from_secs(STABLE_RETRY_RESET_SECS)
                    })
                    .unwrap_or(false)
            {
                session.retries_used = 0;
            }

            if trigger_reason.is_none() && cfg.relaunch_on_disconnect {
                if let Some(disc_at) = session.disconnected_since {
                    let wait_secs = cfg.disconnect_timeout_secs.max(5);
                    if now.duration_since(disc_at) >= Duration::from_secs(wait_secs) {
                        let detail = session
                            .disconnected_reason
                            .as_deref()
                            .unwrap_or("Lost connection");
                        trigger_reason = Some(format!("Disconnected for >{wait_secs}s ({detail})"));
                    }
                }
            }

            if trigger_reason.is_none() && cfg.relaunch_on_home_app && !in_grace {
                if let Some(home_at) = session.home_app_since {
                    if now.duration_since(home_at) >= Duration::from_secs(HOME_APP_CONFIRM_SECS) {
                        trigger_reason = Some("Returned to Roblox Home App".to_string());
                    }
                }
            }

            if let Some(reason) = trigger_reason {
                let cooldown_ok = session
                    .last_relaunch_at
                    .map(|t| {
                        now.duration_since(t)
                            >= Duration::from_secs(cfg.relaunch_cooldown_secs.max(5))
                    })
                    .unwrap_or(true);
                if !cooldown_ok {
                    continue;
                }

                if cfg.max_retries > 0 && session.retries_used >= cfg.max_retries {
                    session.status = "MaxRetries".to_string();
                    session.last_event = format!("Stopped after {} retries", cfg.max_retries);
                    pending_logs.push((
                        "error",
                        session.username.clone(),
                        format!(
                            "Reached max retries ({}) - paused auto-rejoin",
                            cfg.max_retries
                        ),
                    ));
                    continue;
                }

                session.retries_used += 1;
                session.status = "Relaunching".to_string();
                session.last_relaunch_at = Some(now);
                session.connected_since = None;
                session.missing_process_ticks = 0;
                session.last_event = format!("Rejoining ({reason})");
                pending_logs.push((
                    "warn",
                    session.username.clone(),
                    format!(
                        "Auto-rejoining (#{}) due to: {reason}",
                        session.retries_used
                    ),
                ));

                to_relaunch.push(RelaunchPlan {
                    account_id: session.account_id.clone(),
                    username: session.username.clone(),
                    browser_tracker_id: session.browser_tracker_id.clone(),
                    pid_to_close: session.pid,
                    pid_created_at: session.pid_created_at,
                    request: LaunchRequest {
                        account_ids: vec![session.account_id.clone()],
                        place_id: session.place_id,
                        job_id: session.job_id.clone(),
                        vip_link: session.vip_link.clone(),
                        follow_username: session.follow_username.clone(),
                        shuffle_server: session.shuffle_server,
                        shuffle_lowest: session.shuffle_lowest,
                    },
                });
            }
        }

        for (lvl, user, msg) in pending_logs {
            self.push_log(lvl, &user, msg);
        }

        to_relaunch
    }
}

fn is_session_inactive(s: &WatchedSession) -> bool {
    s.paused || s.status == "Relaunching" || s.status == "MaxRetries"
}

fn time_within_skew(a: SystemTime, b: SystemTime, max_skew: Duration) -> bool {
    a.duration_since(b)
        .or_else(|_| b.duration_since(a))
        .map(|d| d <= max_skew)
        .unwrap_or(false)
}

/// Bind running `RobloxPlayerBeta.exe` probes to active watched sessions using a 2-pass strategy:
/// - Pass 1A: Exact `account_id` or `browser_tracker_id` match.
/// - Pass 1B: Sticky already-bound `session.pid` (verified by creation time & non-conflicting tracker).
/// - Pass 2A: Newly-spawned unclaimed process without a tracker (not in `preexisting_pids`,
///            created within `[launched_at - 3s, launched_at + 120s]`).
/// - Pass 2B: Single-unmatched-session fallback to an unclaimed anonymous Roblox window.
fn bind_processes_to_sessions(
    sessions: &HashMap<String, WatchedSession>,
    active_ids: &[String],
    probes: &[RobloxProcessProbe],
) -> HashMap<String, usize> {
    let mut bound: HashMap<String, usize> = HashMap::new();
    let mut claimed_indices: HashSet<usize> = HashSet::new();

    // Helper: score higher when probe has a window and higher working set memory
    let probe_rank = |p: &RobloxProcessProbe| -> (u8, u64, u32) {
        (
            if p.instance.hwnd != 0 { 1 } else { 0 },
            p.instance.memory_mb,
            p.instance.pid,
        )
    };

    // Pass 1A: Exact account_id or browser_tracker_id match
    for acc_id in active_ids {
        let s = &sessions[acc_id];
        let best = probes
            .iter()
            .enumerate()
            .filter(|(idx, p)| {
                !claimed_indices.contains(idx)
                    && (p.instance.account_id.as_deref() == Some(s.account_id.as_str())
                        || (!s.browser_tracker_id.is_empty()
                            && p.instance.tracker_id.as_deref()
                                == Some(s.browser_tracker_id.as_str())))
            })
            .max_by_key(|(_, p)| probe_rank(p))
            .map(|(idx, _)| idx);

        if let Some(idx) = best {
            claimed_indices.insert(idx);
            bound.insert(acc_id.clone(), idx);
        }
    }

    // Collect trackers belonging to any active session so we never steal another session's process
    let active_trackers: HashSet<&str> = active_ids
        .iter()
        .filter_map(|id| {
            let t = sessions[id].browser_tracker_id.as_str();
            if t.is_empty() { None } else { Some(t) }
        })
        .collect();

    // Pass 1B: Sticky already-bound PID persistence (survives later unreadable command lines!)
    for acc_id in active_ids {
        if bound.contains_key(acc_id) {
            continue;
        }
        let s = &sessions[acc_id];
        let Some(old_pid) = s.pid else {
            continue;
        };
        if let Some((idx, p)) = probes
            .iter()
            .enumerate()
            .find(|(idx, p)| !claimed_indices.contains(idx) && p.instance.pid == old_pid)
        {
            // Verify PID was not reused by a different process
            let time_ok = match (s.pid_created_at, p.created_at) {
                (Some(expected), Some(actual)) => {
                    time_within_skew(expected, actual, Duration::from_secs(2))
                }
                _ => true,
            };
            // Verify it does not explicitly carry a different session's tracker
            let tracker_ok = match p.instance.tracker_id.as_deref() {
                Some(t) if !s.browser_tracker_id.is_empty() => t == s.browser_tracker_id,
                Some(t) => !active_trackers.contains(t),
                None => true,
            };
            if time_ok && tracker_ok {
                claimed_indices.insert(idx);
                bound.insert(acc_id.clone(), idx);
            }
        }
    }

    // Pass 2A: Newly-spawned anonymous Roblox process correlation (when Hyperion/bootstrapper hides -b)
    for acc_id in active_ids {
        if bound.contains_key(acc_id) {
            continue;
        }
        let s = &sessions[acc_id];
        let earliest = s
            .launched_at_sys
            .checked_sub(Duration::from_secs(LOG_PRE_LAUNCH_SKEW_SECS))
            .unwrap_or(SystemTime::UNIX_EPOCH);
        let latest = s.launched_at_sys + Duration::from_secs(LOG_MAX_POST_LAUNCH_SECS);

        let best = probes
            .iter()
            .enumerate()
            .filter(|(idx, p)| {
                if claimed_indices.contains(idx) {
                    return false;
                }
                if p.instance.tracker_id.is_some() {
                    return false;
                }
                if s.preexisting_pids.contains(&p.instance.pid) {
                    return false;
                }
                match p.created_at {
                    Some(created) => created >= earliest && created <= latest,
                    None => true,
                }
            })
            .min_by_key(|(_, p)| {
                p.created_at
                    .map(|c| {
                        c.duration_since(s.launched_at_sys)
                            .or_else(|_| s.launched_at_sys.duration_since(c))
                            .unwrap_or(Duration::from_secs(999))
                    })
                    .unwrap_or(Duration::from_secs(500))
            })
            .map(|(idx, _)| idx);

        if let Some(idx) = best {
            claimed_indices.insert(idx);
            bound.insert(acc_id.clone(), idx);
        }
    }

    // Pass 2B: Single-unmatched-session safety net for an unclaimed anonymous Roblox window
    let still_unmatched: Vec<&String> = active_ids
        .iter()
        .filter(|id| !bound.contains_key(*id))
        .collect();
    if still_unmatched.len() == 1 {
        let acc_id = still_unmatched[0];
        let s = &sessions[acc_id];
        let earliest_soft = s
            .launched_at_sys
            .checked_sub(Duration::from_secs(15))
            .unwrap_or(SystemTime::UNIX_EPOCH);

        let best = probes
            .iter()
            .enumerate()
            .filter(|(idx, p)| {
                if claimed_indices.contains(idx) || p.instance.tracker_id.is_some() {
                    return false;
                }
                if p.instance.hwnd == 0 {
                    return false;
                }
                if s.preexisting_pids.contains(&p.instance.pid) {
                    return false;
                }
                match p.created_at {
                    Some(created) => created >= earliest_soft,
                    None => true,
                }
            })
            .max_by_key(|(_, p)| probe_rank(p))
            .map(|(idx, _)| idx);

        if let Some(idx) = best {
            bound.insert(acc_id.clone(), idx);
        }
    }

    bound
}

/// Spawn the native Rust Crash & Disconnect Watchdog supervisor loop.
pub fn spawn_watchdog_loop(state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        loop {
            interval.tick().await;
            if let Err(e) = watchdog_tick(&state).await {
                tracing::warn!("Watchdog tick error: {e}");
            }
        }
    });
}

async fn watchdog_tick(state: &Arc<AppState>) -> anyhow::Result<()> {
    // 1. Fast zero-cost idle check BEFORE locking vault or cloning accounts!
    let plan = {
        let wd = state.watchdog.lock().await;
        wd.prepare_tick_plan()
    };
    let Some(plan) = plan else {
        return Ok(());
    };

    // 2. Read Watchdog config & lightweight account identities only when active sessions exist
    //    (zero cookie cloning, zero AppSettings cloning, zero Desktop RAM stat syscalls).
    let (cfg, accounts, vault_unlocked) = {
        let vault = state.vault.lock().await;
        let unlocked = vault.is_unlocked();
        let cfg = vault.settings_ref().watchdog.clone();
        let accs = if unlocked && cfg.enabled {
            vault.accounts_for_instance_matching()
        } else {
            Vec::new()
        };
        (cfg, accs, unlocked)
    };

    if !vault_unlocked || !cfg.enabled {
        return Ok(());
    }

    // 3. Batch ALL OS process/window inspection and disk log I/O into ONE spawn_blocking call
    //    (zero mutexes held while touching Win32 or disk!).
    let inputs = tokio::task::spawn_blocking(move || {
        let scan = crate::win32::probe_roblox_instances(&accounts);

        let mut discovered_logs: HashMap<String, DiscoveredLog> = HashMap::new();
        let mut log_deltas: HashMap<String, LogDeltaResult> = HashMap::new();

        // Only enumerate %LocalAppData%\Roblox\logs when at least one active session lacks a log
        if !plan.discovery_targets.is_empty() && !scan.probes.is_empty() {
            let recent_logs = list_recent_roblox_player_logs();
            let mut newly_claimed = HashSet::new();
            let total_unattached = plan.discovery_targets.len();

            for target in &plan.discovery_targets {
                if let Some((path, verified)) = find_matching_log_file(
                    &recent_logs,
                    &plan.claimed_logs,
                    &newly_claimed,
                    &plan.retired_logs,
                    target,
                    total_unattached,
                ) {
                    newly_claimed.insert(path.clone());
                    // Read initial delta right away so we don't wait another 5s tick
                    if let Some((new_offset, text)) = read_log_delta(&path, 0) {
                        log_deltas.insert(
                            target.account_id.clone(),
                            LogDeltaResult {
                                generation: target.generation,
                                path: path.clone(),
                                new_offset,
                                text,
                            },
                        );
                    }
                    discovered_logs.insert(
                        target.account_id.clone(),
                        DiscoveredLog {
                            generation: target.generation,
                            path,
                            identity_verified: verified,
                        },
                    );
                }
            }
        }

        // Incrementally tail already-attached logs (skips File::open when file length is unchanged)
        for target in &plan.attached_logs {
            if let Some((new_offset, text)) = read_log_delta(&target.log_path, target.log_offset) {
                log_deltas.insert(
                    target.account_id.clone(),
                    LogDeltaResult {
                        generation: target.generation,
                        path: target.log_path.clone(),
                        new_offset,
                        text,
                    },
                );
            }
        }

        TickInputs {
            probes: scan.probes,
            bootstrapper_running: scan.bootstrapper_running,
            discovered_logs,
            log_deltas,
        }
    })
    .await
    .unwrap_or_default();

    // 4. Evaluate pure state machine under brief Watchdog lock
    let now = Instant::now();
    let to_relaunch = {
        let mut wd = state.watchdog.lock().await;
        wd.evaluate_tick(&cfg, inputs, now)
    };

    // 5. Execute queued auto-rejoins outside the Watchdog lock
    for plan in to_relaunch {
        let tid = plan.browser_tracker_id.clone();
        let pid_to_close = plan.pid_to_close;
        let pid_created_at = plan.pid_created_at;

        let closed_any = tokio::task::spawn_blocking(move || {
            let mut closed = 0usize;
            if !tid.is_empty() {
                closed += crate::win32::close_instances_by_tracker(&tid);
            }
            if let Some(pid) = pid_to_close {
                if crate::win32::close_roblox_pid_verified(pid, pid_created_at, &tid) {
                    closed += 1;
                }
            }
            closed > 0
        })
        .await
        .unwrap_or(false);

        if closed_any {
            tokio::time::sleep(Duration::from_millis(800)).await;
        }

        match crate::commands::execute_launch_internal(state, plan.request, true).await {
            Ok(outcomes) => {
                let mut wd = state.watchdog.lock().await;
                match outcomes.first() {
                    Some(first) if first.success => {
                        wd.push_log(
                            "success",
                            &plan.username,
                            format!("Rejoined: {}", first.message),
                        );
                    }
                    Some(first) => {
                        if let Some(s) = wd.sessions.get_mut(&plan.account_id) {
                            s.status = "Crashed".to_string();
                            s.last_event = format!("Rejoin failed: {}", first.message);
                        }
                        wd.push_log(
                            "error",
                            &plan.username,
                            format!("Rejoin failed: {}", first.message),
                        );
                    }
                    None => {
                        if let Some(s) = wd.sessions.get_mut(&plan.account_id) {
                            s.status = "Crashed".to_string();
                            s.last_event = "Rejoin returned no launch outcome".to_string();
                        }
                        wd.push_log(
                            "error",
                            &plan.username,
                            "Rejoin returned no launch outcome",
                        );
                    }
                }
            }
            Err(e) => {
                let mut wd = state.watchdog.lock().await;
                if let Some(s) = wd.sessions.get_mut(&plan.account_id) {
                    s.status = "Crashed".to_string();
                    s.last_event = format!("Rejoin error: {e}");
                }
                wd.push_log("error", &plan.username, format!("Rejoin error: {e}"));
            }
        }
    }

    Ok(())
}

/// Returns true ONLY for actual Roblox Player game logs (explicitly rejecting CrashHandler logs).
pub(crate) fn is_roblox_player_log_filename(name: &str) -> bool {
    if !name.ends_with("_last.log") || !name.contains("_Player_") {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    !lower.contains("crashhandler") && !lower.contains("crashpad")
}

fn list_recent_roblox_player_logs() -> Vec<(SystemTime, PathBuf)> {
    let Some(local_app) = std::env::var_os("LOCALAPPDATA") else {
        return Vec::new();
    };
    let logs_dir = PathBuf::from(local_app).join("Roblox").join("logs");
    list_recent_roblox_player_logs_in_dir(&logs_dir, SystemTime::now())
}

fn list_recent_roblox_player_logs_in_dir(
    logs_dir: &Path,
    now_sys: SystemTime,
) -> Vec<(SystemTime, PathBuf)> {
    let Ok(entries) = fs::read_dir(logs_dir) else {
        return Vec::new();
    };
    let cutoff = now_sys
        .checked_sub(Duration::from_secs(300))
        .unwrap_or(SystemTime::UNIX_EPOCH);

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let name_os = entry.file_name();
        let name = name_os.to_string_lossy();
        if !is_roblox_player_log_filename(&name) {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            let created = meta
                .created()
                .or_else(|_| meta.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            if created >= cutoff {
                out.push((created, entry.path()));
            }
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out
}

/// Extract structured `BrowserTrackerID` and logged-in `UserID` identities from Roblox log text.
/// Intentionally ignores arbitrary numeric substrings (asset IDs, place IDs) and
/// `RequestFollowUser&userId=...` (which is the followed player's ID, not the logged-in account).
pub(crate) fn extract_log_identities(text: &str) -> LogIdentities {
    static TRACKER_LOG_RE: OnceLock<Regex> = OnceLock::new();
    static GAME_JOIN_UID_RE: OnceLock<Regex> = OnceLock::new();
    static LOCAL_UID_RE: OnceLock<Regex> = OnceLock::new();

    let tracker_re = TRACKER_LOG_RE.get_or_init(|| {
        Regex::new(r#"(?i)(?:suggestedbrowsertrackerid|browsertrackerid)\s*(?:=|:)\s*\[?(\d{4,})\]?"#)
            .unwrap()
    });
    let join_uid_re =
        GAME_JOIN_UID_RE.get_or_init(|| Regex::new(r"(?i)\buserid\s*[:=]\s*(\d+)").unwrap());
    let local_uid_re =
        LOCAL_UID_RE.get_or_init(|| Regex::new(r#"(?i)(?:"userid"|localuserid)\s*[:=]\s*(\d+)"#).unwrap());

    let mut out = LogIdentities::default();

    for cap in tracker_re.captures_iter(text) {
        if let Some(m) = cap.get(1) {
            let tid = m.as_str().to_string();
            if !out.tracker_ids.contains(&tid) {
                out.tracker_ids.push(tid);
            }
        }
    }

    for line in text.lines() {
        // Never treat a RequestFollowUser target userId as the local account's UserID!
        if line.contains("RequestFollowUser") && !line.contains("Report game_join_loadtime") {
            continue;
        }
        if line.contains("Report game_join_loadtime") || line.contains("[FLog::GameJoinLoadTime]") {
            for cap in join_uid_re.captures_iter(line) {
                if let Some(uid) = cap.get(1).and_then(|m| m.as_str().parse::<i64>().ok()) {
                    if uid > 0 && !out.user_ids.contains(&uid) {
                        out.user_ids.push(uid);
                    }
                }
            }
        } else if !line.contains("[FLog::Output]") {
            // Skip [FLog::Output] (arbitrary Lua experience prints/JSON) so another player's
            // printed `"userId": ...` never causes a false identity conflict.
            for cap in local_uid_re.captures_iter(line) {
                if let Some(uid) = cap.get(1).and_then(|m| m.as_str().parse::<i64>().ok()) {
                    if uid > 0 && !out.user_ids.contains(&uid) {
                        out.user_ids.push(uid);
                    }
                }
            }
        }
    }

    out
}

fn find_matching_log_file(
    recent_logs: &[(SystemTime, PathBuf)],
    claimed: &HashSet<PathBuf>,
    newly_claimed: &HashSet<PathBuf>,
    retired: &HashSet<PathBuf>,
    target: &LogDiscoveryTarget,
    total_unattached_sessions: usize,
) -> Option<(PathBuf, bool)> {
    // STRICT directional creation-time window: reject stale logs created > 3s BEFORE launch!
    let earliest_allowed = target
        .launched_at_sys
        .checked_sub(Duration::from_secs(LOG_PRE_LAUNCH_SKEW_SECS))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let latest_allowed = target.launched_at_sys + Duration::from_secs(LOG_MAX_POST_LAUNCH_SECS);

    let mut time_fallback: Option<PathBuf> = None;

    for (created, path) in recent_logs {
        if claimed.contains(path) || newly_claimed.contains(path) || retired.contains(path) {
            continue;
        }
        if *created < earliest_allowed || *created > latest_allowed {
            continue;
        }

        // Scan up to 64 KB of log header for exact structured browserTrackerId / logged-in userId
        let mut header_identities = LogIdentities::default();
        if let Ok(mut f) = File::open(path) {
            let mut buf = vec![0u8; LOG_HEADER_SCAN_BYTES];
            if let Ok(n) = f.read(&mut buf) {
                let head = String::from_utf8_lossy(&buf[..n]);
                header_identities = extract_log_identities(&head);
                if header_identities.matches_session(&target.browser_tracker_id, target.user_id) {
                    return Some((path.clone(), true));
                }
                if header_identities
                    .conflicts_with_session(&target.browser_tracker_id, target.user_id)
                {
                    // Explicitly belongs to a different account — never fall back to it
                    continue;
                }
            }
        }

        // Only allow time fallback when a single session is waiting for a log AND created
        // within 30s after launch AND no conflicting identity was found in the header.
        if total_unattached_sessions == 1
            && time_fallback.is_none()
            && header_identities.tracker_ids.is_empty()
            && header_identities.user_ids.is_empty()
        {
            let post_launch = created
                .duration_since(target.launched_at_sys)
                .unwrap_or_default();
            if post_launch <= Duration::from_secs(30) {
                time_fallback = Some(path.clone());
            }
        }
    }

    time_fallback.map(|p| (p, false))
}

/// Incrementally read newly appended bytes from a Roblox log file.
/// Checks file size via `fs::metadata` BEFORE opening the file (zero open/alloc on idle logs),
/// and aligns chunk-capped reads to `\n` so log lines are never split across ticks.
pub(crate) fn read_log_delta(path: &Path, offset: u64) -> Option<(u64, String)> {
    let len = fs::metadata(path).ok()?.len();
    if len <= offset {
        return None;
    }

    let mut f = File::open(path).ok()?;
    let remaining = len - offset;
    let capped = remaining > MAX_LOG_DELTA_BYTES;
    let to_read = remaining.min(MAX_LOG_DELTA_BYTES) as usize;
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0u8; to_read];
    let n = f.read(&mut buf).ok()?;
    if n == 0 {
        return None;
    }

    let mut effective_n = n;
    if capped {
        if let Some(last_nl) = buf[..n].iter().rposition(|&b| b == b'\n') {
            effective_n = last_nl + 1;
        }
    }

    Some((
        offset + effective_n as u64,
        String::from_utf8_lossy(&buf[..effective_n]).into_owned(),
    ))
}

/// Classify a single Roblox client log line with strict engine-channel isolation.
/// Normal gameplay, Lua `print()`/`warn()` output, SignalR chat disconnects, VoiceChat reconnects,
/// and AssetProvider 403/404 errors ALWAYS return `LogEvent::Ignore`.
pub(crate) fn classify_roblox_log_line(line: &str) -> LogEvent {
    // 1. Explicitly ignore noisy non-gameplay subsystems
    if line.contains("[DFLog::SignalRCoreError]")
        || line.contains("[FLog::SignalR")
        || line.contains("[DFLog::AssetProvider]")
        || line.contains("[FLog::VoiceChat")
        || line.contains("[DFLog::VoiceChat")
        || line.contains("[FLog::HttpTrace")
        || line.contains("[DFLog::HttpTrace")
        || line.contains("[FLog::Analytics")
        || line.contains("[FLog::Telemetry")
    {
        return LogEvent::Ignore;
    }

    // 2. Game join / active connection established
    if line.contains("[FLog::Output] ! Joining game '")
        || line.contains("[DFLog::NetworkClient] Connection accepted from ")
        || line.contains("[FLog::Network] Connection accepted from ")
    {
        return LogEvent::Connected;
    }

    // 3. SingleSurfaceApp lifecycle transitions
    if line.contains("[FLog::SingleSurfaceApp] ") {
        if line.contains("launchUGCGame") {
            return LogEvent::JoiningOrTeleporting;
        }
        if line.contains("shutDown") {
            return LogEvent::Shutdown;
        }
        if line.contains("returnToLuaApp") {
            return LogEvent::ReturnedToHomeApp;
        }
        return LogEvent::Ignore;
    }

    // 4. Genuine Roblox engine network disconnects / kicks / failed connections
    if line.contains("[FLog::Network] ") || line.contains("[DFLog::NetworkClient] ") {
        if let Some(reason) = after_marker(line, "Lost connection with reason :")
            .or_else(|| after_marker(line, "Lost connection with reason:"))
        {
            return LogEvent::Disconnected(clean_reason(reason, "Lost connection"));
        }
        if let Some(reason) = after_marker(line, "Client has been disconnected with reason:") {
            return LogEvent::Disconnected(clean_reason(reason, "Disconnected by server"));
        }
        if let Some(reason) = after_marker(line, "Disconnected from server for reason:") {
            return LogEvent::Disconnected(clean_reason(reason, "Disconnected from server"));
        }
        if let Some(raw_code) = after_marker(line, "Sending disconnect with reason:") {
            let code_str = raw_code.split_whitespace().next().unwrap_or("");
            if let Ok(code) = code_str.parse::<i32>() {
                // Reason 0 is a clean/unspecified local signal; real error/kick codes are non-zero
                if code != 0 {
                    return LogEvent::Disconnected(format!("Disconnect code {code}"));
                }
                return LogEvent::Ignore;
            }
            if !code_str.is_empty() {
                return LogEvent::Disconnected(clean_reason(raw_code, "Disconnect signal"));
            }
        }
        if line.contains("Lost connection to the game server")
            || line.contains("Lost connection to server due to timeout")
            || line.contains("ID_CONNECTION_LOST")
            || line.contains("Connection lost: AckTimeout")
            || line.contains("Connection lost - Cannot contact server")
        {
            return LogEvent::Disconnected("Lost connection to game server".to_string());
        }
        if line.contains("Failed to connect to the Game.")
            || line.contains("Failed to connect to server after falling back")
            || line.contains("Failed to connect to server with RakNet, but fallback")
        {
            return LogEvent::Disconnected("Failed to connect to game server (279)".to_string());
        }
        return LogEvent::Ignore;
    }

    // 5. Genuine engine ErrorPrompt / CoreUI disconnect dialogs (Error 267/277/278/279/273/etc.)
    if line.contains("[FLog::Error] ")
        || line.contains("[DFLog::Error] ")
        || line.contains("[FLog::GuiService] ")
    {
        if let Some(code) = extract_disconnect_error_code(line) {
            return LogEvent::Disconnected(format!("Error Code {code}"));
        }
        if line.contains("ErrorPrompt")
            && (line.contains("kicked")
                || line.contains("Lost connection")
                || line.contains("Disconnected from game")
                || line.contains("Failed to connect to the Game")
                || line.contains("Same account launched")
                || line.contains("disconnected for being idle"))
        {
            return LogEvent::Disconnected("Roblox ErrorPrompt disconnect".to_string());
        }
    }

    LogEvent::Ignore
}

fn after_marker<'a>(line: &'a str, marker: &str) -> Option<&'a str> {
    let idx = line.find(marker)?;
    Some(line[idx + marker.len()..].trim())
}

fn clean_reason(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else if trimmed.chars().count() > 110 {
        let prefix: String = trimmed.chars().take(107).collect();
        format!("{prefix}...")
    } else {
        trimmed.to_string()
    }
}

fn extract_disconnect_error_code(line: &str) -> Option<u32> {
    static ERR_CODE_RE: OnceLock<Regex> = OnceLock::new();
    let re = ERR_CODE_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:error\s*code\s*[:=]?\s*|disconnect\s*code\s*[:=]?\s*)(\d{3})\b")
            .unwrap()
    });
    let code = re
        .captures(line)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<u32>().ok())?;
    // Standard Roblox gameplay disconnect/kick/connection error codes
    match code {
        260..=292 | 524 | 529 | 769..=773 => Some(code),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::RunningInstance;

    fn sample_req(account_id: &str) -> LaunchRequest {
        LaunchRequest {
            account_ids: vec![account_id.to_string()],
            place_id: Some(10449761463),
            job_id: None,
            vip_link: None,
            follow_username: None,
            shuffle_server: false,
            shuffle_lowest: false,
        }
    }

    fn make_probe(
        pid: u32,
        tracker_id: Option<&str>,
        account_id: Option<&str>,
        hwnd: isize,
        created_at: Option<SystemTime>,
    ) -> RobloxProcessProbe {
        RobloxProcessProbe {
            instance: RunningInstance {
                pid,
                hwnd,
                window_title: if hwnd != 0 {
                    "Roblox".to_string()
                } else {
                    "Roblox (Loading...)".to_string()
                },
                memory_mb: 512,
                tracker_id: tracker_id.map(str::to_string),
                account_id: account_id.map(str::to_string),
                username: None,
                rect: None,
                command_line_present: tracker_id.is_some(),
            },
            created_at,
        }
    }

    #[test]
    fn normal_gameplay_logs_never_trigger_disconnect() {
        let noisy_normal_lines = [
            "2026-12-02T19:09:09.466Z,6.466,7c24,6,Error [DFLog::AssetProvider] AssetResolutionWorkflow failed!! adBatchHttpErrorCode: OK",
            "2026-12-02T19:13:13.000Z,258.000,8850,6 [DFLog::SignalRCoreError] ID: 1 Disconnected - stop() called",
            "2026-12-02T19:10:00.000Z,60.000,1234,6 [FLog::Output] Lost connection to matchmaking API, retrying...",
            "2026-12-02T19:10:05.000Z,65.000,1234,6 [FLog::Output] [Chat] TrollUser: You were kicked from this experience (Error Code: 267)",
            "2026-12-02T19:10:10.000Z,70.000,1234,6 [FLog::VoiceChat] Lost connection to voice server, reconnecting",
            "2026-12-02T19:10:15.000Z,75.000,1234,6,Info [DFLog::NetworkClient] Client:Disconnect",
            "2026-12-02T19:10:20.000Z,80.000,1234,7 [FLog::Network] Sending disconnect with reason: 0",
        ];
        for line in noisy_normal_lines {
            assert_eq!(
                classify_roblox_log_line(line),
                LogEvent::Ignore,
                "Expected Ignore for normal gameplay line: {line}"
            );
        }

        assert_eq!(
            classify_roblox_log_line(
                "2026-12-02T19:09:05.450Z,2.450,9f98,6 [FLog::Output] ! Joining game 'a1fc9ff1' place 10449761463 at 10.20.0.133"
            ),
            LogEvent::Connected
        );
        assert_eq!(
            classify_roblox_log_line(
                "2026-12-02T19:09:05.583Z,2.583,6104,6,Info [DFLog::NetworkClient] Connection accepted from 128.116.50.33|52850"
            ),
            LogEvent::Connected
        );
    }

    #[test]
    fn genuine_disconnect_and_error_code_logs_are_classified() {
        let genuine_lines = [
            "2026-12-02T19:08:58.130Z,67.130,9c5c,7,Warning [FLog::Network] Lost connection with reason : This game has been disconnected because you have joined a game from another device",
            "2026-12-02T19:08:58.067Z,67.067,7378,7 [FLog::Network] Client has been disconnected with reason: You were kicked from this experience",
            "2026-12-02T19:20:00.000Z,120.000,1111,7 [FLog::Network] Sending disconnect with reason: 277",
            "2026-12-02T19:20:01.000Z,121.000,1111,7 [FLog::Network] Sending disconnect with reason: 267",
            "2026-12-02T19:20:02.000Z,122.000,1111,6,Error [FLog::Error] ErrorPrompt: Disconnected from game (Error Code: 279)",
            "2026-12-02T19:20:03.000Z,123.000,1111,6,Error [DFLog::NetworkClient] Failed to connect to server after falling back from RbxTransport to RakNet. Disconnect code: 279",
        ];
        for line in genuine_lines {
            assert!(
                matches!(classify_roblox_log_line(line), LogEvent::Disconnected(_)),
                "Expected Disconnected for genuine line: {line}"
            );
        }
    }

    #[test]
    fn healthy_gameplay_with_stripped_tracker_never_triggers_false_rejoin() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig::default();
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();
        let req = sample_req("acc-1");

        wd.register_launch_at(
            "acc-1".into(),
            "PlayerOne".into(),
            12345678,
            "155123456789".into(),
            &req,
            false,
            t0,
            t0_sys,
            HashSet::new(),
        );

        // Process spawned 3s after launch, but Hyperion/bootstrapper stripped `-b` tracker from cmdline!
        let probe_no_tracker = make_probe(4242, None, None, 0x1000, Some(t0_sys + Duration::from_secs(3)));

        // Simulate 5 minutes of 5-second ticks (past STARTUP_GRACE_SECS = 60s and well past 1-2 mins!)
        for step in 1..=60u64 {
            let now = t0 + Duration::from_secs(step * 5);
            let relaunches = wd.evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe_no_tracker.clone()],
                    bootstrapper_running: false,
                    discovered_logs: HashMap::new(),
                    log_deltas: HashMap::new(),
                },
                now,
            );
            assert!(
                relaunches.is_empty(),
                "False rejoin triggered at {}s during healthy gameplay!",
                step * 5
            );
        }

        let s = &wd.sessions["acc-1"];
        assert_eq!(s.pid, Some(4242));
        assert_eq!(s.status, "Connected");
        assert_eq!(s.retries_used, 0);
    }

    #[test]
    fn genuine_disconnect_triggers_rejoin_after_timeout_and_teleport_cancels_it() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig {
            disconnect_timeout_secs: 20,
            ..WatchdogConfig::default()
        };
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();
        let req = sample_req("acc-1");
        let log_path = PathBuf::from("0.749_Player_ABC_last.log");

        wd.register_launch_at(
            "acc-1".into(),
            "PlayerOne".into(),
            12345678,
            "155123456789".into(),
            &req,
            false,
            t0,
            t0_sys,
            HashSet::new(),
        );

        let probe = make_probe(
            9001,
            Some("155123456789"),
            Some("acc-1"),
            0x2000,
            Some(t0_sys + Duration::from_secs(2)),
        );

        // Attach log + initial join at t=5s
        let mut disc = HashMap::new();
        disc.insert(
            "acc-1".into(),
            DiscoveredLog {
                generation: 1,
                path: log_path.clone(),
                identity_verified: true,
            },
        );
        let mut deltas = HashMap::new();
        deltas.insert(
            "acc-1".into(),
            LogDeltaResult {
                generation: 1,
                path: log_path.clone(),
                new_offset: 100,
                text: "[DFLog::NetworkClient] Connection accepted from 1.2.3.4|5000\n".into(),
            },
        );
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe.clone()],
                    bootstrapper_running: false,
                    discovered_logs: disc,
                    log_deltas: deltas,
                },
                t0 + Duration::from_secs(5),
            )
            .is_empty());
        assert_eq!(wd.sessions["acc-1"].status, "Connected");

        // In-game teleport: Sending disconnect followed by Joining game in the same chunk -> stays Connected!
        let mut tp_deltas = HashMap::new();
        tp_deltas.insert(
            "acc-1".into(),
            LogDeltaResult {
                generation: 1,
                path: log_path.clone(),
                new_offset: 250,
                text: "[FLog::Network] Sending disconnect with reason: 260\n[FLog::Output] ! Joining game 'subplace' place 999 at 10.0.0.1\n[DFLog::NetworkClient] Connection accepted from 1.2.3.5|5001\n".into(),
            },
        );
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe.clone()],
                    bootstrapper_running: false,
                    discovered_logs: HashMap::new(),
                    log_deltas: tp_deltas,
                },
                t0 + Duration::from_secs(80),
            )
            .is_empty());
        assert_eq!(wd.sessions["acc-1"].status, "Connected");
        assert!(wd.sessions["acc-1"].disconnected_since.is_none());

        // Now genuine Error 277 disconnect at t=100s
        let mut err_deltas = HashMap::new();
        err_deltas.insert(
            "acc-1".into(),
            LogDeltaResult {
                generation: 1,
                path: log_path.clone(),
                new_offset: 400,
                text: "[FLog::Network] Lost connection with reason : Lost connection to the game server, please reconnect\n".into(),
            },
        );
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe.clone()],
                    bootstrapper_running: false,
                    discovered_logs: HashMap::new(),
                    log_deltas: err_deltas,
                },
                t0 + Duration::from_secs(100),
            )
            .is_empty());
        assert_eq!(wd.sessions["acc-1"].status, "Disconnected");

        // At t=115s (15s < 20s timeout): still waiting
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe.clone()],
                    bootstrapper_running: false,
                    discovered_logs: HashMap::new(),
                    log_deltas: HashMap::new(),
                },
                t0 + Duration::from_secs(115),
            )
            .is_empty());

        // At t=121s (21s >= 20s timeout): triggers rejoin!
        let relaunches = wd.evaluate_tick(
            &cfg,
            TickInputs {
                probes: vec![probe],
                bootstrapper_running: false,
                discovered_logs: HashMap::new(),
                log_deltas: HashMap::new(),
            },
            t0 + Duration::from_secs(121),
        );
        assert_eq!(relaunches.len(), 1);
        assert_eq!(relaunches[0].account_id, "acc-1");
        assert_eq!(relaunches[0].pid_to_close, Some(9001));
    }

    #[test]
    fn crash_requires_two_consecutive_missing_ticks_after_grace() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig::default();
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();
        let req = sample_req("acc-1");

        wd.register_launch_at(
            "acc-1".into(),
            "PlayerOne".into(),
            12345678,
            "155123456789".into(),
            &req,
            false,
            t0,
            t0_sys,
            HashSet::new(),
        );

        let probe = make_probe(
            7777,
            Some("155123456789"),
            Some("acc-1"),
            0x3000,
            Some(t0_sys + Duration::from_secs(2)),
        );

        // Bound and running past grace (t=70s)
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe.clone()],
                    ..Default::default()
                },
                t0 + Duration::from_secs(70),
            )
            .is_empty());

        // Transient single-tick miss at t=75s must NOT immediately trigger crash rejoin
        assert!(wd
            .evaluate_tick(&cfg, TickInputs::default(), t0 + Duration::from_secs(75))
            .is_empty());

        // Process returns on next tick (t=80s) -> resets missing counter
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe],
                    ..Default::default()
                },
                t0 + Duration::from_secs(80),
            )
            .is_empty());

        // Real crash: absent for 2 consecutive ticks (t=85s, t=90s) -> rejoins on 2nd miss
        assert!(wd
            .evaluate_tick(&cfg, TickInputs::default(), t0 + Duration::from_secs(85))
            .is_empty());
        let relaunches =
            wd.evaluate_tick(&cfg, TickInputs::default(), t0 + Duration::from_secs(90));
        assert_eq!(relaunches.len(), 1);
        assert_eq!(wd.sessions["acc-1"].status, "Relaunching");
    }

    #[test]
    fn rejects_stale_and_crashhandler_logs_and_prevents_follow_user_cross_binding() {
        // CrashHandler logs must be rejected
        assert!(!is_roblox_player_log_filename(
            "0.749.0.7491426_20261202T190903Z_Player_7B2F5_CrashHandler_last.log"
        ));
        assert!(is_roblox_player_log_filename(
            "0.749.0.7491426_20261202T190903Z_Player_BF051_last.log"
        ));

        // RequestFollowUser target userId must NOT be misidentified as the local account's userId
        let follow_log_text = "\
            2026-12-02T19:09:03.928Z [FLog::Warning] Set-Cookie RBXEventTrackerV2 from https://apis.roblox.com/browser-tracker-api/device/initialize?suggestedbrowserTrackerId=111222333444\n\
            2026-12-02T19:09:04.100Z [FLog::Output] PlaceLauncher.ashx?request=RequestFollowUser&userId=999888777\n\
            2026-12-02T19:09:05.450Z [FLog::GameJoinLoadTime] Report game_join_loadtime: placeid:10449761463, userid:555444333,\n";
        let ids = extract_log_identities(follow_log_text);
        assert_eq!(ids.tracker_ids, vec!["111222333444".to_string()]);
        assert_eq!(ids.user_ids, vec![555444333]);
        assert!(!ids.user_ids.contains(&999888777));

        // Stale log created 30s BEFORE launch must be rejected even if tracker & userId match!
        let tmp = std::env::temp_dir().join(format!(
            "obsidian_wd_test_{}",
            std::process::id()
        ));
        let _ = fs::create_dir_all(&tmp);
        let stale_path = tmp.join("0.749_20261202T190000Z_Player_STALE_last.log");
        let fresh_path = tmp.join("0.749_20261202T190100Z_Player_FRESH_last.log");
        fs::write(&stale_path, follow_log_text).unwrap();
        fs::write(&fresh_path, follow_log_text).unwrap();

        let launch_sys = SystemTime::now();
        let recent = vec![
            (launch_sys + Duration::from_secs(2), fresh_path.clone()),
            (launch_sys - Duration::from_secs(30), stale_path.clone()),
        ];
        let target = LogDiscoveryTarget {
            account_id: "acc-1".into(),
            generation: 2,
            browser_tracker_id: "111222333444".into(),
            user_id: 555444333,
            launched_at_sys: launch_sys,
        };

        // Even when only the stale log exists (before fresh is created), it MUST be rejected!
        let only_stale = vec![(launch_sys - Duration::from_secs(30), stale_path.clone())];
        assert!(find_matching_log_file(
            &only_stale,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new(),
            &target,
            1
        )
        .is_none());

        // When fresh log is retired (e.g. from prior run), it MUST also be rejected!
        let mut retired = HashSet::new();
        retired.insert(fresh_path.clone());
        assert!(find_matching_log_file(
            &recent,
            &HashSet::new(),
            &HashSet::new(),
            &retired,
            &target,
            1
        )
        .is_none());

        // When fresh log is unretired and post-launch, it matches with verified identity!
        let matched = find_matching_log_file(
            &recent,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new(),
            &target,
            1,
        );
        assert_eq!(matched, Some((fresh_path.clone(), true)));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn multi_instance_does_not_steal_other_sessions_process_or_log() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig::default();
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();

        wd.register_launch_at(
            "acc-a".into(),
            "Alpha".into(),
            1001,
            "111111111111".into(),
            &sample_req("acc-a"),
            false,
            t0,
            t0_sys,
            HashSet::new(),
        );
        // Second account launches 2s later while PID 5001 (Alpha) already exists
        let mut preexisting_b = HashSet::new();
        preexisting_b.insert(5001);
        wd.register_launch_at(
            "acc-b".into(),
            "Beta".into(),
            1002,
            "222222222222".into(),
            &sample_req("acc-b"),
            false,
            t0 + Duration::from_secs(2),
            t0_sys + Duration::from_secs(2),
            preexisting_b,
        );

        // Alpha's process is running (without tracker), Beta hasn't spawned yet
        let probe_a = make_probe(5001, None, None, 0x1000, Some(t0_sys + Duration::from_secs(1)));
        let _ = wd.evaluate_tick(
            &cfg,
            TickInputs {
                probes: vec![probe_a.clone()],
                bootstrapper_running: true,
                ..Default::default()
            },
            t0 + Duration::from_secs(5),
        );
        assert_eq!(wd.sessions["acc-a"].pid, Some(5001));
        assert_eq!(wd.sessions["acc-b"].pid, None);

        // Now Beta spawns PID 5002 -> each binds its own PID cleanly
        let probe_b = make_probe(5002, None, None, 0x2000, Some(t0_sys + Duration::from_secs(6)));
        let _ = wd.evaluate_tick(
            &cfg,
            TickInputs {
                probes: vec![probe_a, probe_b],
                bootstrapper_running: false,
                ..Default::default()
            },
            t0 + Duration::from_secs(10),
        );
        assert_eq!(wd.sessions["acc-a"].pid, Some(5001));
        assert_eq!(wd.sessions["acc-b"].pid, Some(5002));
    }

    #[test]
    fn read_log_delta_aligns_chunk_boundary_to_newline() {
        let tmp = std::env::temp_dir().join(format!(
            "obsidian_wd_delta_{}.log",
            std::process::id()
        ));
        // Create a file slightly larger than MAX_LOG_DELTA_BYTES where a key line crosses the 256 KB boundary
        let line = "2026-12-02T19:09:05.000Z [FLog::Output] padding line for chunk test 0123456789abcdef\n";
        let mut content = String::with_capacity((MAX_LOG_DELTA_BYTES as usize) + 512);
        while content.len() < (MAX_LOG_DELTA_BYTES as usize) - 20 {
            content.push_str(line);
        }
        let target_line = "2026-12-02T19:09:05.583Z [DFLog::NetworkClient] Connection accepted from 128.116.50.33|52850\n";
        content.push_str(target_line);
        fs::write(&tmp, &content).unwrap();

        let (off1, chunk1) = read_log_delta(&tmp, 0).expect("first chunk");
        assert!(chunk1.ends_with('\n'));
        assert!(off1 < content.len() as u64);

        let (off2, chunk2) = read_log_delta(&tmp, off1).expect("second chunk");
        assert_eq!(off2, content.len() as u64);
        assert!(chunk2.contains("Connection accepted from 128.116.50.33|52850"));
        assert!(read_log_delta(&tmp, off2).is_none());

        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn bootstrapper_running_extends_startup_grace_and_unverified_wrong_log_unbinds() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig::default();
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();

        wd.register_launch_at(
            "acc-1".into(),
            "PlayerOne".into(),
            12345678,
            "155123456789".into(),
            &sample_req("acc-1"),
            false,
            t0,
            t0_sys,
            HashSet::new(),
        );

        // At t=75s (> 60s normal grace) while Fishstrap/Bloxstrap is still updating Roblox,
        // Watchdog must NOT declare a crash even across multiple ticks.
        for step in 0..3u64 {
            let relaunches = wd.evaluate_tick(
                &cfg,
                TickInputs {
                    probes: Vec::new(),
                    bootstrapper_running: true,
                    ..Default::default()
                },
                t0 + Duration::from_secs(75 + step * 5),
            );
            assert!(relaunches.is_empty());
            assert_eq!(wd.sessions["acc-1"].status, "Starting");
        }

        // Attach an unverified fallback log that turns out to belong to a DIFFERENT account
        // AND contains a disconnect line -> must unbind immediately without arming disconnect!
        let wrong_log = PathBuf::from("0.749_Player_WRONG_last.log");
        let probe = make_probe(
            8181,
            Some("155123456789"),
            Some("acc-1"),
            0x4000,
            Some(t0_sys + Duration::from_secs(90)),
        );
        let mut disc = HashMap::new();
        disc.insert(
            "acc-1".into(),
            DiscoveredLog {
                generation: 1,
                path: wrong_log.clone(),
                identity_verified: false,
            },
        );
        let mut deltas = HashMap::new();
        deltas.insert(
            "acc-1".into(),
            LogDeltaResult {
                generation: 1,
                path: wrong_log,
                new_offset: 200,
                text: "2026-12-02T19:09:03Z [FLog::Warning] suggestedbrowserTrackerId=999999999999\n2026-12-02T19:09:10Z [FLog::Network] Lost connection with reason : kicked\n".into(),
            },
        );

        let relaunches = wd.evaluate_tick(
            &cfg,
            TickInputs {
                probes: vec![probe],
                bootstrapper_running: false,
                discovered_logs: disc,
                log_deltas: deltas,
            },
            t0 + Duration::from_secs(95),
        );
        assert!(relaunches.is_empty());
        assert!(wd.sessions["acc-1"].log_path.is_none());
        assert!(wd.sessions["acc-1"].disconnected_since.is_none());
        assert_eq!(wd.sessions["acc-1"].status, "Connected");
    }

    #[test]
    fn retries_reset_after_sustained_healthy_gameplay() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig::default();
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();
        let req = sample_req("acc-1");

        wd.register_launch_at(
            "acc-1".into(),
            "PlayerOne".into(),
            12345678,
            "155123456789".into(),
            &req,
            false,
            t0,
            t0_sys,
            HashSet::new(),
        );
        wd.sessions.get_mut("acc-1").unwrap().retries_used = 3;

        let probe = make_probe(
            3333,
            Some("155123456789"),
            Some("acc-1"),
            0x5000,
            Some(t0_sys + Duration::from_secs(2)),
        );

        // Transition to Connected past grace at t=65s
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe.clone()],
                    ..Default::default()
                },
                t0 + Duration::from_secs(65),
            )
            .is_empty());
        assert_eq!(wd.sessions["acc-1"].retries_used, 3);

        // After STABLE_RETRY_RESET_SECS (600s) of uninterrupted healthy gameplay -> retries reset to 0
        assert!(wd
            .evaluate_tick(
                &cfg,
                TickInputs {
                    probes: vec![probe],
                    ..Default::default()
                },
                t0 + Duration::from_secs(65 + STABLE_RETRY_RESET_SECS),
            )
            .is_empty());
        assert_eq!(wd.sessions["acc-1"].retries_used, 0);
    }

    #[test]
    fn direct_launch_pid_spawned_just_before_register_is_not_blacklisted() {
        let mut wd = WatchdogManager::new_in_memory();
        let cfg = WatchdogConfig::default();
        let t0 = Instant::now();
        let t0_sys = SystemTime::now();
        let cutoff = t0_sys - Duration::from_secs(LOG_PRE_LAUNCH_SKEW_SECS);

        // Simulate an unrelated pre-existing PID (30s old) AND the newly-spawned PID (500ms old)
        // that ShellExecuteW already started before register_launch() executed.
        let old_pid_time = t0_sys - Duration::from_secs(30);
        let new_pid_time = t0_sys - Duration::from_millis(500);
        let preexisting = crate::win32::filter_preexisting_pids(
            vec![(1111, Some(old_pid_time)), (2222, Some(new_pid_time))],
            cutoff,
        );
        assert!(preexisting.contains(&1111));
        assert!(!preexisting.contains(&2222));

        wd.register_launch_at(
            "acc-1".into(),
            "DirectLaunchUser".into(),
            12345678,
            "155123456789".into(),
            &sample_req("acc-1"),
            false,
            t0,
            t0_sys,
            preexisting,
        );

        let old_probe = make_probe(1111, None, None, 0x1000, Some(old_pid_time));
        let new_probe = make_probe(2222, None, None, 0x2000, Some(new_pid_time));

        // Past startup grace (75s): must bind to 2222 (NOT 1111!) and never falsely rejoin!
        let relaunches = wd.evaluate_tick(
            &cfg,
            TickInputs {
                probes: vec![old_probe, new_probe],
                ..Default::default()
            },
            t0 + Duration::from_secs(75),
        );
        assert!(relaunches.is_empty());
        assert_eq!(wd.sessions["acc-1"].pid, Some(2222));
        assert_eq!(wd.sessions["acc-1"].status, "Connected");
    }

    #[test]
    fn clean_reason_truncates_multibyte_utf8_without_panicking_and_ignores_lua_output_userid() {
        // Multi-byte UTF-8 kick reason exceeding 110 bytes and 110 chars (CJK + emoji + smart quotes)
        let utf8_kick = format!(
            "[FLog::Network] Lost connection with reason : {}",
            "サーバーから切断されました🚀“エラー”".repeat(12)
        );
        match classify_roblox_log_line(&utf8_kick) {
            LogEvent::Disconnected(reason) => {
                assert!(reason.ends_with("..."));
                assert_eq!(reason.chars().count(), 110);
            }
            other => panic!("Expected Disconnected, got {other:?}"),
        }

        // [FLog::Output] Lua JSON printing another player's `"userId"` must NOT be extracted
        let lua_json = "2026-12-02T19:10:00Z [FLog::Output] {\"userId\": 987654321, \"msg\": \"hello\"}\n";
        let ids = extract_log_identities(lua_json);
        assert!(ids.user_ids.is_empty());
    }
}
