use crate::models::{Account, RunningInstance, SystemProtectionStatus, WindowGeometry};
use anyhow::{anyhow, bail, Result};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::fs::{File, OpenOptions};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;

#[cfg(windows)]
use windows::core::{w, PCWSTR};
#[cfg(windows)]
use windows::Win32::Foundation::{
    CloseHandle, BOOL, FILETIME, HANDLE, HWND, LPARAM, RECT, UNICODE_STRING,
};
#[cfg(windows)]
use windows::Win32::NetworkManagement::IpHelper::{
    IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
};
#[cfg(windows)]
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
#[cfg(windows)]
use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
#[cfg(windows)]
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CLASSES_ROOT, KEY_READ,
};
#[cfg(windows)]
use windows::Win32::System::Threading::{
    CreateMutexW, GetProcessTimes, OpenProcess, TerminateProcess,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};
#[cfg(windows)]
use windows::Win32::UI::Shell::ShellExecuteW;
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowPlacement, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId,
    IsIconic, IsWindowVisible, MoveWindow, SetForegroundWindow, ShowWindow, SystemParametersInfoW,
    SPI_GETWORKAREA, SW_RESTORE, SW_SHOWNORMAL, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    WINDOWPLACEMENT,
};

#[cfg(windows)]
use windows::Wdk::System::Threading::{NtQueryInformationProcess, ProcessCommandLineInformation};

/// Rich internal snapshot of a running `RobloxPlayerBeta.exe` instance for Watchdog correlation.
#[derive(Debug, Clone)]
pub(crate) struct RobloxProcessProbe {
    pub instance: RunningInstance,
    pub created_at: Option<SystemTime>,
}

/// Snapshot of Roblox game processes plus whether any known Roblox bootstrapper is currently active.
#[derive(Debug, Clone, Default)]
pub(crate) struct RobloxProcessScan {
    pub probes: Vec<RobloxProcessProbe>,
    pub bootstrapper_running: bool,
}

#[cfg(windows)]
struct OwnedHandle(HANDLE);

#[cfg(windows)]
impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

#[cfg(windows)]
#[derive(Debug, Clone)]
struct CachedProcCmd {
    creation_ft: u64,
    tracker_id: Option<String>,
    is_game_proc: bool,
    is_helper_proc: bool,
    command_line_present: bool,
}

#[cfg(windows)]
fn proc_cmd_cache() -> &'static Mutex<HashMap<u32, CachedProcCmd>> {
    static CACHE: OnceLock<Mutex<HashMap<u32, CachedProcCmd>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

struct CachedVersionDir {
    checked_at: Instant,
    dir: Option<PathBuf>,
}

fn version_dir_cache() -> &'static Mutex<Option<CachedVersionDir>> {
    static CACHE: OnceLock<Mutex<Option<CachedVersionDir>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

const VERSION_DIR_CACHE_TTL: Duration = Duration::from_secs(60);

/// Holds OS-level handles for Multi-Roblox (`ROBLOX_singletonMutex`) and Error 773 cookie lock.
pub struct ProtectionManager {
    #[cfg(windows)]
    multi_mutex: Option<HANDLE>,
    #[cfg(not(windows))]
    multi_mutex: Option<()>,
    multi_error: Option<String>,
    cookie_lock_file: Option<File>,
    cookie_lock_path: Option<String>,
    cookie_lock_error: Option<String>,
}

// SAFETY: HANDLE (mutex) is synchronized by our Mutex<ProtectionManager> in AppState.
unsafe impl Send for ProtectionManager {}
unsafe impl Sync for ProtectionManager {}

impl ProtectionManager {
    pub fn new() -> Self {
        Self {
            multi_mutex: None,
            multi_error: None,
            cookie_lock_file: None,
            cookie_lock_path: None,
            cookie_lock_error: None,
        }
    }

    pub fn set_multi_roblox(&mut self, enabled: bool) {
        self.multi_error = None;
        #[cfg(windows)]
        {
            if enabled {
                if self.multi_mutex.is_none() {
                    unsafe {
                        match CreateMutexW(None, true, w!("ROBLOX_singletonMutex")) {
                            Ok(handle) if !handle.is_invalid() => {
                                self.multi_mutex = Some(handle);
                            }
                            Ok(_) => {
                                self.multi_error =
                                    Some("CreateMutexW returned invalid handle".to_string());
                            }
                            Err(e) => {
                                self.multi_error = Some(format!(
                                    "Could not acquire ROBLOX_singletonMutex (close existing Roblox first): {e}"
                                ));
                            }
                        }
                    }
                }
            } else if let Some(handle) = self.multi_mutex.take() {
                unsafe {
                    let _ = CloseHandle(handle);
                }
            }
        }
    }

    pub fn set_cookie_lock_773(&mut self, enabled: bool) {
        self.cookie_lock_error = None;
        if !enabled {
            self.cookie_lock_file = None;
            return;
        }
        if self.cookie_lock_file.is_some() {
            return;
        }
        let Some(local_app) = std::env::var_os("LOCALAPPDATA") else {
            self.cookie_lock_error = Some("LOCALAPPDATA environment variable unavailable".into());
            return;
        };
        let path = PathBuf::from(local_app)
            .join("Roblox")
            .join("LocalStorage")
            .join("RobloxCookies.dat");
        self.cookie_lock_path = Some(path.to_string_lossy().to_string());

        if !path.exists() {
            self.cookie_lock_error = Some(
                "RobloxCookies.dat not found yet (launch Roblox once to create it)".to_string(),
            );
            return;
        }

        #[cfg(windows)]
        {
            match OpenOptions::new()
                .read(true)
                .write(true)
                .share_mode(0) // FileShare.None — prevents concurrent Roblox instances from corrupting cookies
                .open(&path)
            {
                Ok(file) => {
                    self.cookie_lock_file = Some(file);
                }
                Err(e) => {
                    self.cookie_lock_error = Some(format!(
                        "Could not exclusively lock RobloxCookies.dat (another process may hold it): {e}"
                    ));
                }
            }
        }
    }

    pub fn status(&self) -> SystemProtectionStatus {
        SystemProtectionStatus {
            multi_roblox_active: self.multi_mutex.is_some(),
            multi_roblox_error: self.multi_error.clone(),
            cookie_lock_773_active: self.cookie_lock_file.is_some(),
            cookie_lock_773_path: self.cookie_lock_path.clone(),
            cookie_lock_773_error: self.cookie_lock_error.clone(),
            roblox_version_dir: detect_roblox_version_dir()
                .map(|p| p.to_string_lossy().to_string()),
        }
    }
}

impl Drop for ProtectionManager {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Some(handle) = self.multi_mutex.take() {
            unsafe {
                let _ = CloseHandle(handle);
            }
        }
        self.cookie_lock_file = None;
    }
}

/// Detect the active Roblox `version-*` directory containing `RobloxPlayerBeta.exe`
/// (supporting official Roblox, Fishstrap, and Bloxstrap), cached briefly to avoid repeated disk walks.
pub fn detect_roblox_version_dir() -> Option<PathBuf> {
    if let Ok(guard) = version_dir_cache().lock() {
        if let Some(ref cached) = *guard {
            if cached.checked_at.elapsed() < VERSION_DIR_CACHE_TTL {
                match &cached.dir {
                    Some(dir) if dir.join("RobloxPlayerBeta.exe").exists() => {
                        return Some(dir.clone());
                    }
                    None => return None,
                    _ => {}
                }
            }
        }
    }

    let found = detect_roblox_version_dir_uncached();
    if let Ok(mut guard) = version_dir_cache().lock() {
        *guard = Some(CachedVersionDir {
            checked_at: Instant::now(),
            dir: found.clone(),
        });
    }
    found
}

fn detect_roblox_version_dir_uncached() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Some(reg_path) = read_roblox_default_icon_registry() {
            let p = PathBuf::from(reg_path.trim_matches('"'));
            if let Some(parent) = p.parent() {
                if parent.join("RobloxPlayerBeta.exe").exists() {
                    return Some(parent.to_path_buf());
                }
            }
        }
    }

    let mut search_roots = Vec::with_capacity(5);
    if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local_app);
        search_roots.push(local.join("Roblox").join("Versions"));
        search_roots.push(local.join("Fishstrap").join("Versions"));
        search_roots.push(local.join("Bloxstrap").join("Versions"));
    }
    search_roots.push(PathBuf::from(r"C:\Program Files (x86)\Roblox\Versions"));
    search_roots.push(PathBuf::from(r"C:\Program Files\Roblox\Versions"));

    let mut newest: Option<(SystemTime, PathBuf)> = None;
    for root in search_roots {
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() && path.join("RobloxPlayerBeta.exe").exists() {
                    let mtime = entry
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(UNIX_EPOCH);
                    if newest.as_ref().map(|(t, _)| mtime > *t).unwrap_or(true) {
                        newest = Some((mtime, path));
                    }
                }
            }
        }
    }
    newest.map(|(_, p)| p)
}

#[cfg(windows)]
fn read_roblox_default_icon_registry() -> Option<String> {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CLASSES_ROOT,
            w!("roblox\\DefaultIcon"),
            0,
            KEY_READ,
            &mut hkey,
        )
        .is_err()
        {
            return None;
        }
        let mut buf = [0u16; 512];
        let mut cb_data = (buf.len() * 2) as u32;
        let res = RegQueryValueExW(
            hkey,
            PCWSTR::null(),
            None,
            None,
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut cb_data),
        );
        let _ = RegCloseKey(hkey);
        if res.is_err() {
            return None;
        }
        let len = (cb_data as usize) / 2;
        let end = buf[..len.min(buf.len())]
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(len.min(buf.len()));
        Some(String::from_utf16_lossy(&buf[..end]))
    }
}

/// Launch a `roblox-player:` URI via Windows ShellExecuteW.
pub fn launch_roblox_uri(uri: &str) -> Result<()> {
    #[cfg(windows)]
    {
        let wide_uri: Vec<u16> = uri.encode_utf16().chain(std::iter::once(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                HWND::default(),
                w!("open"),
                PCWSTR(wide_uri.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res.0 as isize) <= 32 {
            bail!(
                "ShellExecuteW failed to open roblox-player URI (code {}). Ensure Roblox Player is installed.",
                res.0 as isize
            );
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = uri;
        bail!("Launching Roblox Player is only supported on Windows")
    }
}

/// Extract a numeric `BrowserTrackerID` from any Roblox / Fishstrap / Bloxstrap command line:
/// - `-b 123456789012`, `-b=123456789012`, `-b "123456789012"`
/// - `--browserTrackerId 123456789012`, `--browserTrackerId=123456789012`
/// - `browsertrackerid:123456789012` (direct `roblox-player:` protocol URI)
/// - `browserTrackerId=123456789012` / `browserTrackerId%3D123456789012` / `browserTrackerId%253D123456789012`
pub(crate) fn extract_browser_tracker_id(cmd: &str) -> Option<String> {
    static TRACKER_RE: OnceLock<Regex> = OnceLock::new();
    let re = TRACKER_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:(?:^|[\s"+&?;/])(?:-b|--browsertrackerid)(?:=|\s+)["']?(\d{4,})|browsertrackerid(?::|=|%3d|%253d)(\d{4,}))"#,
        )
        .unwrap()
    });
    re.captures(cmd)
        .and_then(|cap| cap.get(1).or_else(|| cap.get(2)))
        .map(|m| m.as_str().to_string())
}

/// Returns true if a `RobloxPlayerBeta.exe` command line belongs to an actual game client launch
/// (classic CLI flags, Bloxstrap/Fishstrap flags, or direct `roblox-player:` protocol URI).
pub(crate) fn is_roblox_game_command_line(cmd: &str) -> bool {
    if is_roblox_helper_command_line(cmd) {
        return false;
    }
    let lower = cmd.to_ascii_lowercase();
    lower.contains(" -t ")
        || lower.contains(" -j ")
        || lower.contains(" -b ")
        || lower.contains(" -b=")
        || lower.contains("--play")
        || lower.contains("--app")
        || lower.contains("--browsertrackerid")
        || lower.contains("roblox-player:")
        || lower.contains("launchmode:")
        || lower.contains("browsertrackerid:")
        || lower.contains("placelauncherurl:")
        || lower.contains("gameinfo:")
}

/// Returns true if a command line explicitly belongs to a crash handler / auxiliary subprocess.
pub(crate) fn is_roblox_helper_command_line(cmd: &str) -> bool {
    let lower = cmd.to_ascii_lowercase();
    lower.contains("--crashpad")
        || lower.contains("--crashcounter")
        || lower.contains("--type=")
        || lower.contains("robloxcrashhandler")
}

/// Zero-allocation ASCII case-insensitive comparison against a NUL-terminated UTF-16 slice.
pub(crate) fn utf16_eq_ignore_ascii_case(wide: &[u16], ascii: &str) -> bool {
    let bytes = ascii.as_bytes();
    let mut i = 0usize;
    while i < wide.len() && wide[i] != 0 {
        if i >= bytes.len() {
            return false;
        }
        let c = wide[i];
        if c > 0x7f || (c as u8).to_ascii_lowercase() != bytes[i].to_ascii_lowercase() {
            return false;
        }
        i += 1;
    }
    i == bytes.len()
}

/// Enumerate all running `RobloxPlayerBeta.exe` processes, extract `BrowserTrackerID` using
/// kernel `ProcessCommandLineInformation` (no `PROCESS_VM_READ`), match them to vault accounts,
/// and read window rectangles (including minimized windows) + memory usage.
pub fn list_roblox_instances(accounts: &[Account]) -> Vec<RunningInstance> {
    probe_roblox_instances(accounts)
        .probes
        .into_iter()
        .map(|p| p.instance)
        .collect()
}

/// Snapshot running `RobloxPlayerBeta.exe` PIDs that were clearly created *before* `cutoff`
/// (i.e. pre-existing instances from earlier launches). Any process created at or after `cutoff`
/// is excluded so a brand-new direct `roblox-player:` launch that spawns before `register_launch`
/// runs is never falsely blacklisted.
pub(crate) fn current_preexisting_roblox_pids(cutoff: SystemTime) -> HashSet<u32> {
    #[cfg(windows)]
    {
        let (pids, _) = scan_roblox_pids_and_bootstrappers();
        filter_preexisting_pids(
            pids.into_iter()
                .map(|pid| (pid, read_process_creation_time(pid))),
            cutoff,
        )
    }
    #[cfg(not(windows))]
    {
        let _ = cutoff;
        HashSet::new()
    }
}

/// Pure helper selecting only PIDs whose observed creation timestamp is strictly older than `cutoff`.
pub(crate) fn filter_preexisting_pids<I>(entries: I, cutoff: SystemTime) -> HashSet<u32>
where
    I: IntoIterator<Item = (u32, Option<SystemTime>)>,
{
    entries
        .into_iter()
        .filter_map(|(pid, created)| match created {
            Some(ts) if ts < cutoff => Some(pid),
            _ => None,
        })
        .collect()
}

/// Rich process scan used by the Watchdog and `list_roblox_instances`.
pub(crate) fn probe_roblox_instances(accounts: &[Account]) -> RobloxProcessScan {
    #[cfg(not(windows))]
    {
        let _ = accounts;
        return RobloxProcessScan::default();
    }

    #[cfg(windows)]
    {
        let (pids, bootstrapper_running) = scan_roblox_pids_and_bootstrappers();
        if pids.is_empty() {
            // Prune command-line cache when no Roblox processes are alive
            if let Ok(mut cache) = proc_cmd_cache().lock() {
                if !cache.is_empty() {
                    cache.clear();
                }
            }
            return RobloxProcessScan {
                probes: Vec::new(),
                bootstrapper_running,
            };
        }

        // Only query windows belonging to actual RobloxPlayerBeta.exe PIDs
        let windows_by_pid = collect_windows_for_pids(&pids);

        // Build fast tracker -> account index lookup once when accounts exist
        let tracker_to_account: HashMap<&str, &Account> = accounts
            .iter()
            .filter(|a| !a.browser_tracker_id.is_empty())
            .map(|a| (a.browser_tracker_id.as_str(), a))
            .collect();

        // Prune dead PIDs from the command-line cache
        if let Ok(mut cache) = proc_cmd_cache().lock() {
            cache.retain(|pid, _| pids.contains(pid));
        }

        let mut probes = Vec::with_capacity(pids.len());
        for pid in pids {
            let info = inspect_roblox_process(pid);
            let win_info = windows_by_pid.get(&pid);

            if info.is_helper_proc && win_info.is_none() {
                continue;
            }

            // Include if it has game launch args, OR a visible/minimized window, OR if command-line
            // inspection was blocked while the client is already allocating game memory (>= 40 MB).
            let include = info.is_game_proc
                || win_info.is_some()
                || (!info.command_line_present && info.memory_mb >= 40);
            if !include {
                continue;
            }

            let matched = info
                .tracker_id
                .as_deref()
                .and_then(|tid| tracker_to_account.get(tid).copied());

            let (hwnd, title, rect) = match win_info {
                Some(w) => (
                    w.hwnd.0 as isize,
                    if w.title.is_empty() {
                        "Roblox".to_string()
                    } else {
                        w.title.clone()
                    },
                    Some(w.rect.clone()),
                ),
                None => (0, "Roblox (Loading...)".to_string(), None),
            };

            probes.push(RobloxProcessProbe {
                instance: RunningInstance {
                    pid,
                    hwnd,
                    window_title: title,
                    memory_mb: info.memory_mb,
                    tracker_id: info.tracker_id,
                    account_id: matched.map(|a| a.id.clone()),
                    username: matched.map(|a| a.username.clone()),
                    rect,
                    command_line_present: info.command_line_present,
                },
                created_at: info.created_at,
            });
        }
        probes.sort_by_key(|p| p.instance.pid);
        RobloxProcessScan {
            probes,
            bootstrapper_running,
        }
    }
}

/// Close any existing `RobloxPlayerBeta.exe` processes matching a specific `BrowserTrackerID`.
pub fn close_instances_by_tracker(tracker_id: &str) -> usize {
    if tracker_id.is_empty() {
        return 0;
    }
    #[cfg(windows)]
    {
        let (pids, _) = scan_roblox_pids_and_bootstrappers();
        let mut closed = 0;
        for pid in pids {
            let info = inspect_roblox_process(pid);
            if info.tracker_id.as_deref() == Some(tracker_id) && kill_process(pid).is_ok() {
                closed += 1;
            }
        }
        closed
    }
    #[cfg(not(windows))]
    {
        0
    }
}

/// Terminate a specific `RobloxPlayerBeta.exe` PID only after verifying it is still Roblox,
/// matches its recorded creation timestamp (protecting against OS PID reuse), and does not
/// belong to a different account's `BrowserTrackerID`.
pub(crate) fn close_roblox_pid_verified(
    pid: u32,
    expected_created_at: Option<SystemTime>,
    expected_tracker_id: &str,
) -> bool {
    #[cfg(windows)]
    {
        let (pids, _) = scan_roblox_pids_and_bootstrappers();
        if !pids.contains(&pid) {
            return false;
        }
        let info = inspect_roblox_process(pid);

        // Never kill a process that explicitly advertises a DIFFERENT account's tracker ID.
        if let Some(ref actual_tid) = info.tracker_id {
            if !expected_tracker_id.is_empty() && actual_tid != expected_tracker_id {
                return false;
            }
        }

        // Verify creation timestamp matches within 2 seconds to prevent PID-reuse mistakes.
        if let (Some(expected), Some(actual)) = (expected_created_at, info.created_at) {
            let skew = actual
                .duration_since(expected)
                .or_else(|_| expected.duration_since(actual))
                .unwrap_or(Duration::from_secs(999));
            if skew > Duration::from_secs(2) {
                return false;
            }
        }

        kill_process(pid).is_ok()
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, expected_created_at, expected_tracker_id);
        false
    }
}

pub fn kill_process(pid: u32) -> Result<()> {
    #[cfg(windows)]
    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, false, pid)
            .map_err(|e| anyhow!("OpenProcess({pid}) failed: {e}"))?;
        let _guard = OwnedHandle(handle);
        TerminateProcess(handle, 1).map_err(|e| anyhow!("TerminateProcess({pid}) failed: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        bail!("Unsupported OS")
    }
}

pub fn focus_window(hwnd: isize) -> Result<()> {
    #[cfg(windows)]
    unsafe {
        if hwnd == 0 {
            bail!("Window handle is not ready yet");
        }
        let h = HWND(hwnd as *mut _);
        let _ = ShowWindow(h, SW_RESTORE);
        let _ = SetForegroundWindow(h);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
        bail!("Unsupported OS")
    }
}

pub fn move_window(hwnd: isize, rect: &WindowGeometry) -> Result<()> {
    #[cfg(windows)]
    unsafe {
        if hwnd == 0 {
            bail!("Invalid window handle");
        }
        let h = HWND(hwnd as *mut _);
        let _ = ShowWindow(h, SW_RESTORE);
        MoveWindow(h, rect.x, rect.y, rect.width, rect.height, true)
            .map_err(|e| anyhow!("MoveWindow failed: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (hwnd, rect);
        bail!("Unsupported OS")
    }
}

/// Arrange all visible Roblox Player windows neatly into a responsive screen grid.
pub fn tile_roblox_windows(
    accounts: &[Account],
    columns: Option<u32>,
    padding: i32,
) -> Result<usize> {
    #[cfg(not(windows))]
    {
        let _ = (accounts, columns, padding);
        bail!("Window tiling is only supported on Windows")
    }

    #[cfg(windows)]
    {
        let instances: Vec<RunningInstance> = list_roblox_instances(accounts)
            .into_iter()
            .filter(|i| i.hwnd != 0)
            .collect();
        let count = instances.len();
        if count == 0 {
            return Ok(0);
        }

        let mut work_area = RECT::default();
        unsafe {
            SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                Some(&mut work_area as *mut _ as *mut _),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
            .map_err(|e| anyhow!("Failed to query desktop work area: {e}"))?;
        }

        let screen_w = (work_area.right - work_area.left).max(640);
        let screen_h = (work_area.bottom - work_area.top).max(480);

        let cols = columns
            .filter(|&c| c > 0)
            .unwrap_or_else(|| (count as f64).sqrt().ceil() as u32)
            .min(count as u32) as i32;
        let rows = ((count as i32) + cols - 1) / cols;

        let pad = padding.clamp(0, 40);
        let cell_w = ((screen_w - pad * (cols + 1)) / cols).max(240);
        let cell_h = ((screen_h - pad * (rows + 1)) / rows).max(180);

        let mut moved = 0usize;
        for (idx, inst) in instances.iter().enumerate() {
            let col = (idx as i32) % cols;
            let row = (idx as i32) / cols;
            let x = work_area.left + pad + col * (cell_w + pad);
            let y = work_area.top + pad + row * (cell_h + pad);
            let geom = WindowGeometry {
                x,
                y,
                width: cell_w,
                height: cell_h,
            };
            if move_window(inst.hwnd, &geom).is_ok() {
                moved += 1;
            }
        }
        Ok(moved)
    }
}

/// Native Win32 ICMP ping (`IcmpSendEcho`) returning roundtrip time in milliseconds.
pub fn icmp_ping_ms(ipv4_str: &str, timeout_ms: u32) -> Option<u32> {
    #[cfg(not(windows))]
    {
        let _ = (ipv4_str, timeout_ms);
        None
    }

    #[cfg(windows)]
    {
        let addr: std::net::Ipv4Addr = ipv4_str.parse().ok()?;
        let ip_u32 = u32::from_ne_bytes(addr.octets());
        unsafe {
            let handle = IcmpCreateFile().ok()?;
            let send_data = b"obsidianrbx-ping";
            // 8-byte aligned stack buffer matching ICMP_ECHO_REPLY alignment on x64
            let mut reply_buf =
                [0u64; (std::mem::size_of::<ICMP_ECHO_REPLY>() + 16 + 16 + 7) / 8];
            let count = IcmpSendEcho(
                handle,
                ip_u32,
                send_data.as_ptr() as *const _,
                send_data.len() as u16,
                None,
                reply_buf.as_mut_ptr() as *mut _,
                std::mem::size_of_val(&reply_buf) as u32,
                timeout_ms,
            );
            let _ = IcmpCloseHandle(handle);
            if count > 0 {
                let reply = std::ptr::read_unaligned(reply_buf.as_ptr() as *const ICMP_ECHO_REPLY);
                if reply.Status == 0 {
                    return Some(reply.RoundTripTime);
                }
            }
            None
        }
    }
}

#[cfg(windows)]
fn scan_roblox_pids_and_bootstrappers() -> (Vec<u32>, bool) {
    const BOOTSTRAPPERS: &[&str] = &[
        "Fishstrap.exe",
        "Bloxstrap.exe",
        "Voidstrap.exe",
        "RobloxPlayerLauncher.exe",
        "RobloxPlayerInstaller.exe",
    ];

    let mut pids = Vec::new();
    let mut bootstrapper_running = false;

    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return (pids, false);
        };
        let _guard = OwnedHandle(snap);
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                if utf16_eq_ignore_ascii_case(&entry.szExeFile, "RobloxPlayerBeta.exe") {
                    pids.push(entry.th32ProcessID);
                } else if !bootstrapper_running
                    && BOOTSTRAPPERS
                        .iter()
                        .any(|b| utf16_eq_ignore_ascii_case(&entry.szExeFile, b))
                {
                    bootstrapper_running = true;
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
    }
    (pids, bootstrapper_running)
}

#[cfg(windows)]
struct InspectedProcess {
    memory_mb: u64,
    created_at: Option<SystemTime>,
    tracker_id: Option<String>,
    is_game_proc: bool,
    is_helper_proc: bool,
    command_line_present: bool,
}

#[cfg(windows)]
fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

#[cfg(windows)]
fn filetime_u64_to_system_time(ft_100ns: u64) -> Option<SystemTime> {
    // Windows FILETIME epoch is 1601-01-01; Unix epoch is 1970-01-01 (11,644,473,600s later).
    const WINDOWS_TO_UNIX_EPOCH_100NS: u64 = 116_444_736_000_000_000;
    let unix_100ns = ft_100ns.checked_sub(WINDOWS_TO_UNIX_EPOCH_100NS)?;
    let secs = unix_100ns / 10_000_000;
    let nanos = ((unix_100ns % 10_000_000) * 100) as u32;
    Some(UNIX_EPOCH + Duration::new(secs, nanos))
}

#[cfg(windows)]
fn read_process_creation_time(pid: u32) -> Option<SystemTime> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let _guard = OwnedHandle(handle);
        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user).ok()?;
        filetime_u64_to_system_time(filetime_to_u64(creation))
    }
}

/// Inspect a Roblox process using ONE single `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` handle:
/// - `GetProcessTimes` (creation timestamp for PID-reuse immunity & launch correlation)
/// - `GetProcessMemoryInfo` (working set MB)
/// - `NtQueryInformationProcess(ProcessCommandLineInformation)` (cached per `(pid, creation_ft)`,
///   requiring zero `PROCESS_VM_READ` and zero `ReadProcessMemory` into Hyperion-protected memory).
#[cfg(windows)]
fn inspect_roblox_process(pid: u32) -> InspectedProcess {
    let mut out = InspectedProcess {
        memory_mb: 0,
        created_at: None,
        tracker_id: None,
        is_game_proc: false,
        is_helper_proc: false,
        command_line_present: false,
    };

    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return out;
        };
        let _guard = OwnedHandle(handle);

        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let creation_ft = if GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user)
            .is_ok()
        {
            let ft = filetime_to_u64(creation);
            out.created_at = filetime_u64_to_system_time(ft);
            ft
        } else {
            0
        };

        let mut pmc = PROCESS_MEMORY_COUNTERS::default();
        if GetProcessMemoryInfo(
            handle,
            &mut pmc,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
        .is_ok()
        {
            out.memory_mb = (pmc.WorkingSetSize as u64) / (1024 * 1024);
        }

        // Fast path: reuse cached parsed command-line metadata when (pid, creation_ft) matches.
        if creation_ft != 0 {
            if let Ok(cache) = proc_cmd_cache().lock() {
                if let Some(cached) = cache.get(&pid) {
                    if cached.creation_ft == creation_ft && cached.command_line_present {
                        out.tracker_id = cached.tracker_id.clone();
                        out.is_game_proc = cached.is_game_proc;
                        out.is_helper_proc = cached.is_helper_proc;
                        out.command_line_present = true;
                        return out;
                    }
                }
            }
        }

        if let Some(cmd) = read_process_command_line_limited(handle) {
            out.command_line_present = true;
            out.is_helper_proc = is_roblox_helper_command_line(&cmd);
            out.is_game_proc = is_roblox_game_command_line(&cmd);
            out.tracker_id = extract_browser_tracker_id(&cmd);

            if creation_ft != 0 {
                if let Ok(mut cache) = proc_cmd_cache().lock() {
                    cache.insert(
                        pid,
                        CachedProcCmd {
                            creation_ft,
                            tracker_id: out.tracker_id.clone(),
                            is_game_proc: out.is_game_proc,
                            is_helper_proc: out.is_helper_proc,
                            command_line_present: true,
                        },
                    );
                }
            }
        }
    }

    out
}

/// Query a process's command line via kernel `NtQueryInformationProcess(ProcessCommandLineInformation)`.
/// Works with `PROCESS_QUERY_LIMITED_INFORMATION` alone (no `PROCESS_VM_READ`, no `ReadProcessMemory`).
#[cfg(windows)]
unsafe fn read_process_command_line_limited(handle: HANDLE) -> Option<String> {
    const INITIAL_CAP: usize = 4096;
    const MAX_CAP: usize = 65_536;

    // 8-byte aligned backing buffer (`Vec<u64>`) for `UNICODE_STRING` + UTF-16 payload.
    let mut words = vec![0u64; INITIAL_CAP / 8];
    let mut ret_len = 0u32;

    let mut status = NtQueryInformationProcess(
        handle,
        ProcessCommandLineInformation,
        words.as_mut_ptr() as *mut _,
        (words.len() * 8) as u32,
        &mut ret_len,
    );

    if status.is_err() && (ret_len as usize) > words.len() * 8 && (ret_len as usize) <= MAX_CAP {
        let needed_words = ((ret_len as usize) + 7) / 8;
        words.resize(needed_words, 0);
        status = NtQueryInformationProcess(
            handle,
            ProcessCommandLineInformation,
            words.as_mut_ptr() as *mut _,
            (words.len() * 8) as u32,
            &mut ret_len,
        );
    }

    if status.is_err() {
        return None;
    }

    let buf_start = words.as_ptr() as usize;
    let buf_end = buf_start + words.len() * 8;
    let us = &*(words.as_ptr() as *const UNICODE_STRING);
    let byte_len = us.Length as usize;
    if byte_len == 0 || us.Buffer.is_null() {
        return None;
    }

    let str_start = us.Buffer.0 as usize;
    let str_end = str_start.checked_add(byte_len)?;
    if str_start < buf_start || str_end > buf_end {
        return None;
    }

    let wide = std::slice::from_raw_parts(us.Buffer.0, byte_len / 2);
    Some(String::from_utf16_lossy(wide))
}

#[cfg(windows)]
struct WindowEntry {
    hwnd: HWND,
    title: String,
    rect: WindowGeometry,
    area: i64,
}

#[cfg(windows)]
struct EnumWindowsCtx<'a> {
    target_pids: &'a [u32],
    results: HashMap<u32, WindowEntry>,
}

/// Enumerate visible (including minimized!) main windows ONLY for the requested `target_pids`,
/// skipping all unrelated desktop windows before calling `GetWindowRect` or `GetWindowTextW`.
#[cfg(windows)]
fn collect_windows_for_pids(target_pids: &[u32]) -> HashMap<u32, WindowEntry> {
    let mut ctx = EnumWindowsCtx {
        target_pids,
        results: HashMap::with_capacity(target_pids.len()),
    };

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut EnumWindowsCtx<'_>);

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || !ctx.target_pids.contains(&pid) {
            return BOOL(1);
        }

        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }

        let is_minimized = IsIconic(hwnd).as_bool();
        let geom = if is_minimized {
            // Minimized windows report (-32000, -32000, 160x28) via GetWindowRect;
            // query their restored bounds via GetWindowPlacement so they stay tracked!
            let mut wp = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            if GetWindowPlacement(hwnd, &mut wp).is_ok() {
                let r = wp.rcNormalPosition;
                let w = (r.right - r.left).max(0);
                let h = (r.bottom - r.top).max(0);
                if w < 100 || h < 80 {
                    return BOOL(1);
                }
                WindowGeometry {
                    x: r.left,
                    y: r.top,
                    width: w,
                    height: h,
                }
            } else {
                WindowGeometry {
                    x: 0,
                    y: 0,
                    width: 800,
                    height: 600,
                }
            }
        } else {
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return BOOL(1);
            }
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w < 100 || h < 80 {
                return BOOL(1);
            }
            WindowGeometry {
                x: rect.left,
                y: rect.top,
                width: w,
                height: h,
            }
        };

        let mut title_buf = [0u16; 256];
        let copied = GetWindowTextW(hwnd, &mut title_buf);
        let title = if copied > 0 {
            String::from_utf16_lossy(&title_buf[..copied as usize])
        } else {
            String::new()
        };

        let area = (geom.width as i64) * (geom.height as i64);
        let replace = ctx
            .results
            .get(&pid)
            .map(|old| area > old.area)
            .unwrap_or(true);
        if replace {
            ctx.results.insert(
                pid,
                WindowEntry {
                    hwnd,
                    title,
                    rect: geom,
                    area,
                },
            );
        }
        BOOL(1)
    }

    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_tracker_id_from_all_launch_formats() {
        // Classic / Bloxstrap / Fishstrap CLI `-b` flag
        assert_eq!(
            extract_browser_tracker_id(
                r#""C:\Roblox\RobloxPlayerBeta.exe" --app -t ticket123 -j https://assetgame.roblox.com/... -b 152341891234 --rloc=en_us"#
            ).as_deref(),
            Some("152341891234")
        );
        assert_eq!(
            extract_browser_tracker_id(r#"RobloxPlayerBeta.exe -b="998877665544""#).as_deref(),
            Some("998877665544")
        );
        assert_eq!(
            extract_browser_tracker_id(r#"RobloxPlayerBeta.exe --browserTrackerId 112233445566"#)
                .as_deref(),
            Some("112233445566")
        );
        // Modern direct `roblox-player:` protocol URI
        assert_eq!(
            extract_browser_tracker_id(
                "RobloxPlayerBeta.exe roblox-player:1+launchmode:play+gameinfo:ABC+launchtime:1700000000+placelauncherurl:https%3A%2F%2Fassetgame.roblox.com%2Fgame%2FPlaceLauncher.ashx%3Frequest%3DRequestFollowUser%26userId%3D999+browsertrackerid:145678234567+robloxLocale:en_us"
            ).as_deref(),
            Some("145678234567")
        );
        // Encoded inside placelauncherurl when standalone browsertrackerid is absent
        assert_eq!(
            extract_browser_tracker_id(
                "RobloxPlayerBeta.exe -j https%3A%2F%2Fassetgame.roblox.com%2Fgame%2FPlaceLauncher.ashx%3Frequest%3DRequestGame%26browserTrackerId%3D166554433221%26placeId%3D12345"
            ).as_deref(),
            Some("166554433221")
        );
        // Double URL-encoded inside placelauncherurl
        assert_eq!(
            extract_browser_tracker_id(
                "RobloxPlayerBeta.exe -j https%253A%252F%252Fassetgame.roblox.com%252FPlaceLauncher.ashx%253FbrowserTrackerId%253D177889900112"
            ).as_deref(),
            Some("177889900112")
        );
        // Must not falsely match unrelated `-b` substring inside paths/flags
        assert_eq!(
            extract_browser_tracker_id(r#""C:\foo-b 12345\RobloxPlayerBeta.exe" --no-b 99999"#),
            None
        );
    }

    #[test]
    fn preexisting_pid_filter_excludes_old_and_keeps_just_launched_pids() {
        let now = SystemTime::now();
        let cutoff = now - Duration::from_secs(3);

        // Exercises the real zero-allocation Toolhelp32 + GetProcessTimes snapshot path cleanly.
        let live = current_preexisting_roblox_pids(cutoff);
        assert!(!live.contains(&0));

        // Pure cutoff logic: PID created 30s ago IS pre-existing; PID created 1s ago (just
        // spawned by ShellExecuteW before register_launch ran) MUST NOT be blacklisted!
        let filtered = filter_preexisting_pids(
            vec![
                (1001, Some(now - Duration::from_secs(30))),
                (1002, Some(now - Duration::from_secs(1))),
                (1003, Some(now + Duration::from_secs(1))),
                (1004, None),
            ],
            cutoff,
        );
        assert!(filtered.contains(&1001));
        assert!(!filtered.contains(&1002));
        assert!(!filtered.contains(&1003));
        assert!(!filtered.contains(&1004));
    }

    #[test]
    fn distinguishes_game_vs_helper_command_lines() {
        assert!(is_roblox_game_command_line(
            "RobloxPlayerBeta.exe roblox-player:1+launchmode:play+browsertrackerid:123456789012"
        ));
        assert!(is_roblox_game_command_line(
            "RobloxPlayerBeta.exe --play -t tick -j url -b 123456789012"
        ));
        assert!(is_roblox_game_command_line(
            "RobloxPlayerBeta.exe --app"
        ));
        assert!(!is_roblox_game_command_line(
            "RobloxCrashHandler.exe --crashCounter Win-ROBLOXPlayer-Crash"
        ));
        assert!(!is_roblox_game_command_line(
            "RobloxPlayerBeta.exe --crashpad --no-rate-limit"
        ));
    }

    #[test]
    fn utf16_case_insensitive_match_handles_nul_and_case() {
        let mut buf = [0u16; 32];
        for (i, u) in "robloxplayerbeta.EXE".encode_utf16().enumerate() {
            buf[i] = u;
        }
        assert!(utf16_eq_ignore_ascii_case(&buf, "RobloxPlayerBeta.exe"));
        assert!(!utf16_eq_ignore_ascii_case(&buf, "RobloxPlayerBeta.ex"));
        assert!(!utf16_eq_ignore_ascii_case(&buf, "RobloxPlayerBeta.exe2"));
        assert!(!utf16_eq_ignore_ascii_case(&buf, "RobloxCrashHandler.exe"));
    }
}
