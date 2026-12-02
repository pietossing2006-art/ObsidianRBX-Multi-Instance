use crate::commands::AppState;
use crate::models::{
    LaunchRequest, WatchedSessionView, WatchdogLogEntry, WatchdogStatusSnapshot,
};
use chrono::Utc;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

const MAX_LOG_ENTRIES: usize = 80;
const STARTUP_GRACE_SECS: u64 = 45;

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
}

pub struct WatchdogManager {
    sessions: HashMap<String, WatchedSession>,
    logs: VecDeque<WatchdogLogEntry>,
    log_file: Option<PathBuf>,
}

impl WatchdogManager {
    pub fn with_log_dir(logs_dir: &Path) -> Self {
        let log_file = logs_dir.join("watchdog.log");
        Self {
            sessions: HashMap::new(),
            logs: VecDeque::with_capacity(MAX_LOG_ENTRIES),
            log_file: Some(log_file),
        }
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
        let existing_retries = if is_watchdog_relaunch {
            self.sessions
                .get(&account_id)
                .map(|s| s.retries_used)
                .unwrap_or(0)
        } else {
            0
        };

        let now = Instant::now();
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
            launched_at_sys: SystemTime::now(),
            launched_at_iso: Utc::now().to_rfc3339(),
            disconnected_since: None,
            last_relaunch_at: if is_watchdog_relaunch { Some(now) } else { None },
            last_event: if is_watchdog_relaunch {
                format!("Watchdog relaunch attempt #{existing_retries}")
            } else {
                "Launched and enrolled in Watchdog".to_string()
            },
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
            s.last_event = if paused {
                "Paused by user".to_string()
            } else {
                "Resumed monitoring".to_string()
            };
            let u = s.username.clone();
            self.push_log("info", &u, if paused { "Watchdog paused" } else { "Watchdog resumed" });
        }
    }

    pub fn unwatch(&mut self, account_id: &str) {
        if let Some(s) = self.sessions.remove(account_id) {
            self.push_log("info", &s.username, "Removed from Watchdog");
        }
    }

    pub fn clear_all(&mut self) {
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
    let (cfg, accounts, vault_unlocked) = {
        let vault = state.vault.lock().await;
        let status = vault.status();
        (
            vault.settings().watchdog,
            vault.accounts_cloned().unwrap_or_default(),
            status.unlocked,
        )
    };

    if !vault_unlocked || !cfg.enabled {
        return Ok(());
    }

    // Quick check if there are any active sessions before enumerating OS processes
    let has_sessions = {
        let wd = state.watchdog.lock().await;
        !wd.sessions.is_empty()
    };
    if !has_sessions {
        return Ok(());
    }

    let instances =
        tokio::task::spawn_blocking(move || crate::win32::list_roblox_instances(&accounts))
            .await
            .unwrap_or_default();

    let recent_logs = tokio::task::spawn_blocking(list_recent_roblox_player_logs)
        .await
        .unwrap_or_default();

    let mut to_relaunch: Vec<(String, String, String, LaunchRequest)> = Vec::new();
    let now = Instant::now();

    {
        let mut wd = state.watchdog.lock().await;
        let claimed_logs: HashSet<PathBuf> = wd
            .sessions
            .values()
            .filter_map(|s| s.log_path.clone())
            .collect();
        let mut newly_claimed: HashSet<PathBuf> = HashSet::new();
        let mut pending_logs: Vec<(&'static str, String, String)> = Vec::new();

        for session in wd.sessions.values_mut() {
            if session.paused || session.status == "Relaunching" || session.status == "MaxRetries" {
                continue;
            }

            let matching_inst = instances.iter().find(|i| {
                i.account_id.as_deref() == Some(session.account_id.as_str())
                    || (!session.browser_tracker_id.is_empty()
                        && i.tracker_id.as_deref() == Some(session.browser_tracker_id.as_str()))
            });

            let in_grace = now.duration_since(session.launched_at)
                < Duration::from_secs(STARTUP_GRACE_SECS);

            // Attach native Roblox log file if not attached yet
            if session.log_path.is_none() && matching_inst.is_some() {
                if let Some(found) = find_matching_log_file(
                    &recent_logs,
                    &claimed_logs,
                    &newly_claimed,
                    session,
                ) {
                    newly_claimed.insert(found.clone());
                    session.log_path = Some(found);
                    session.log_offset = 0;
                }
            }

            // Read newly appended log lines incrementally
            let mut home_app_triggered = false;
            if let Some(log_path) = session.log_path.clone() {
                if let Some((new_offset, text)) = read_log_delta(&log_path, session.log_offset) {
                    session.log_offset = new_offset;
                    for line in text.lines() {
                        if line.contains("[FLog::Output] ! Joining game '")
                            || line.contains("Connection accepted from")
                        {
                            if session.status != "Connected" {
                                pending_logs.push((
                                    "success",
                                    session.username.clone(),
                                    "Connected to Roblox game server".to_string(),
                                ));
                            }
                            session.status = "Connected".to_string();
                            session.disconnected_since = None;
                            session.last_event = "Connected to server".to_string();
                        } else if line.contains("[FLog::Network] Sending disconnect with reason:")
                            || line.contains("Lost connection")
                            || line.contains("You were kicked from this experience")
                        {
                            if session.disconnected_since.is_none() {
                                session.disconnected_since = Some(now);
                                session.status = "Disconnected".to_string();
                                session.last_event =
                                    "Disconnect detected in Roblox log".to_string();
                                pending_logs.push((
                                    "warn",
                                    session.username.clone(),
                                    "Disconnect / kick detected in Roblox log".to_string(),
                                ));
                            }
                        } else if cfg.relaunch_on_home_app
                            && line.contains("[FLog::SingleSurfaceApp] returnToLuaApp")
                        {
                            home_app_triggered = true;
                        }
                    }
                }
            }

            // Evaluate liveness & trigger conditions
            let mut trigger_reason: Option<String> = None;

            if let Some(inst) = matching_inst {
                session.pid = Some(inst.pid);
                if session.status == "Starting" && !in_grace {
                    session.status = "Connected".to_string();
                    session.last_event = format!("Running (PID {})", inst.pid);
                }
            } else {
                session.pid = None;
                if !in_grace && cfg.relaunch_on_crash {
                    session.status = "Crashed".to_string();
                    session.last_event = "Roblox process closed unexpectedly".to_string();
                    trigger_reason = Some("Process crash / unexpected exit".to_string());
                }
            }

            if trigger_reason.is_none() && cfg.relaunch_on_disconnect {
                if let Some(disc_at) = session.disconnected_since {
                    if now.duration_since(disc_at)
                        >= Duration::from_secs(cfg.disconnect_timeout_secs.max(5))
                    {
                        trigger_reason = Some(format!(
                            "Disconnected for >{}s",
                            cfg.disconnect_timeout_secs
                        ));
                    }
                }
            }

            if trigger_reason.is_none() && home_app_triggered && !in_grace {
                trigger_reason = Some("Returned to Roblox Home App".to_string());
            }

            if let Some(reason) = trigger_reason {
                let cooldown_ok = session
                    .last_relaunch_at
                    .map(|t| now.duration_since(t) >= Duration::from_secs(cfg.relaunch_cooldown_secs.max(5)))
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
                        format!("Reached max retries ({}) - paused auto-rejoin", cfg.max_retries),
                    ));
                    continue;
                }

                session.retries_used += 1;
                session.status = "Relaunching".to_string();
                session.last_relaunch_at = Some(now);
                session.last_event = format!("Rejoining ({reason})");
                pending_logs.push((
                    "warn",
                    session.username.clone(),
                    format!(
                        "Auto-rejoining (#{}) due to: {reason}",
                        session.retries_used
                    ),
                ));

                to_relaunch.push((
                    session.account_id.clone(),
                    session.username.clone(),
                    session.browser_tracker_id.clone(),
                    LaunchRequest {
                        account_ids: vec![session.account_id.clone()],
                        place_id: session.place_id,
                        job_id: session.job_id.clone(),
                        vip_link: session.vip_link.clone(),
                        follow_username: session.follow_username.clone(),
                        shuffle_server: session.shuffle_server,
                        shuffle_lowest: session.shuffle_lowest,
                    },
                ));
            }
        }

        for (lvl, user, msg) in pending_logs {
            wd.push_log(lvl, &user, msg);
        }
    }

    // Execute queued auto-rejoins outside the Watchdog lock
    for (acc_id, username, tracker_id, req) in to_relaunch {
        if !tracker_id.is_empty() {
            let tid = tracker_id.clone();
            let _ = tokio::task::spawn_blocking(move || crate::win32::close_instances_by_tracker(&tid))
                .await;
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
        match crate::commands::execute_launch_internal(state, req, true).await {
            Ok(outcomes) => {
                let mut wd = state.watchdog.lock().await;
                if let Some(first) = outcomes.first() {
                    if first.success {
                        wd.push_log("success", &username, format!("Rejoined: {}", first.message));
                    } else {
                        if let Some(s) = wd.sessions.get_mut(&acc_id) {
                            s.status = "Crashed".to_string();
                            s.last_event = format!("Rejoin failed: {}", first.message);
                        }
                        wd.push_log("error", &username, format!("Rejoin failed: {}", first.message));
                    }
                }
            }
            Err(e) => {
                let mut wd = state.watchdog.lock().await;
                if let Some(s) = wd.sessions.get_mut(&acc_id) {
                    s.status = "Crashed".to_string();
                    s.last_event = format!("Rejoin error: {e}");
                }
                wd.push_log("error", &username, format!("Rejoin error: {e}"));
            }
        }
    }

    Ok(())
}

fn list_recent_roblox_player_logs() -> Vec<(SystemTime, PathBuf)> {
    let Some(local_app) = std::env::var_os("LOCALAPPDATA") else {
        return Vec::new();
    };
    let logs_dir = PathBuf::from(local_app).join("Roblox").join("logs");
    let Ok(entries) = fs::read_dir(&logs_dir) else {
        return Vec::new();
    };
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(900))
        .unwrap_or(SystemTime::UNIX_EPOCH);

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with("_last.log") || !name.contains("_Player_") {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            let created = meta
                .created()
                .or_else(|_| meta.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            if created >= cutoff {
                out.push((created, path));
            }
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out
}

fn find_matching_log_file(
    recent_logs: &[(SystemTime, PathBuf)],
    claimed: &HashSet<PathBuf>,
    newly_claimed: &HashSet<PathBuf>,
    session: &WatchedSession,
) -> Option<PathBuf> {
    let mut time_fallback: Option<PathBuf> = None;

    for (created, path) in recent_logs {
        if claimed.contains(path) || newly_claimed.contains(path) {
            continue;
        }
        // Only consider logs created at or slightly before/after launch
        let diff_secs = created
            .duration_since(session.launched_at_sys)
            .or_else(|_| session.launched_at_sys.duration_since(*created))
            .map(|d| d.as_secs())
            .unwrap_or(999);
        if diff_secs > 90 {
            continue;
        }

        // Scan up to 48 KB of log header for exact browserTrackerId / userId / placeId match
        if let Ok(mut f) = File::open(path) {
            let mut buf = vec![0u8; 49_152];
            if let Ok(n) = f.read(&mut buf) {
                let head = String::from_utf8_lossy(&buf[..n]);
                if (!session.browser_tracker_id.is_empty()
                    && head.contains(&session.browser_tracker_id))
                    || (session.user_id > 0 && head.contains(&session.user_id.to_string()))
                {
                    return Some(path.clone());
                }
            }
        }

        if time_fallback.is_none() && diff_secs <= 20 {
            time_fallback = Some(path.clone());
        }
    }
    time_fallback
}

fn read_log_delta(path: &Path, offset: u64) -> Option<(u64, String)> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len <= offset {
        return None;
    }
    let to_read = ((len - offset).min(131_072)) as usize;
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0u8; to_read];
    let n = f.read(&mut buf).ok()?;
    Some((offset + n as u64, String::from_utf8_lossy(&buf[..n]).to_string()))
}
