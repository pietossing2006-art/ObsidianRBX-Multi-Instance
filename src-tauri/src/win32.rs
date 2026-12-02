use crate::models::{Account, RunningInstance, SystemProtectionStatus, WindowGeometry};
use anyhow::{anyhow, bail, Result};
use regex::Regex;
use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::path::PathBuf;
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;

#[cfg(windows)]
use windows::core::{w, PCWSTR, PWSTR};
#[cfg(windows)]
use windows::Win32::Foundation::{CloseHandle, BOOL, HANDLE, HWND, LPARAM, RECT};
#[cfg(windows)]
use windows::Win32::NetworkManagement::IpHelper::{
    IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
};
#[cfg(windows)]
use windows::Win32::System::Diagnostics::Debug::ReadProcessMemory;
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
    CreateMutexW, OpenProcess, TerminateProcess, PEB, PROCESS_BASIC_INFORMATION,
    PROCESS_QUERY_INFORMATION, PROCESS_TERMINATE, PROCESS_VM_READ, RTL_USER_PROCESS_PARAMETERS,
};
#[cfg(windows)]
use windows::Win32::UI::Shell::ShellExecuteW;
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    IsWindowVisible, MoveWindow, SetForegroundWindow, ShowWindow, SystemParametersInfoW,
    SPI_GETWORKAREA, SW_RESTORE, SW_SHOWNORMAL, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
};

#[cfg(windows)]
use windows::Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation};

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

/// Detect the active Roblox `version-*` directory containing `RobloxPlayerBeta.exe`.
pub fn detect_roblox_version_dir() -> Option<PathBuf> {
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

    let mut search_roots = Vec::new();
    if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
        search_roots.push(PathBuf::from(local_app).join("Roblox").join("Versions"));
    }
    search_roots.push(PathBuf::from(r"C:\Program Files (x86)\Roblox\Versions"));
    search_roots.push(PathBuf::from(r"C:\Program Files\Roblox\Versions"));

    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    for root in search_roots {
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() && path.join("RobloxPlayerBeta.exe").exists() {
                    let mtime = entry
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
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

fn tracker_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"-b\s+(\d+)").unwrap())
}

/// Enumerate all running `RobloxPlayerBeta.exe` processes, extract `-b <BrowserTrackerID>` from PEB,
/// match them to vault accounts, and read window rectangles + memory usage.
pub fn list_roblox_instances(accounts: &[Account]) -> Vec<RunningInstance> {
    #[cfg(not(windows))]
    {
        let _ = accounts;
        return Vec::new();
    }

    #[cfg(windows)]
    {
        let pids = find_process_ids_by_name("RobloxPlayerBeta.exe");
        let windows_by_pid = collect_visible_windows_by_pid();

        let mut results = Vec::new();
        for pid in pids {
            let cmd = read_process_command_line(pid);
            let tracker_id = cmd.as_deref().and_then(|c| {
                tracker_regex()
                    .captures(c)
                    .and_then(|cap| cap.get(1))
                    .map(|m| m.as_str().to_string())
            });

            // Skip helper subprocesses that have neither a visible window nor launch args
            let win_info = windows_by_pid.get(&pid);
            let is_game_proc = cmd
                .as_deref()
                .map(|c| c.contains("-t ") || c.contains("-j ") || c.contains("-b "))
                .unwrap_or(false);
            if !is_game_proc && win_info.is_none() {
                continue;
            }

            let matched = tracker_id.as_deref().and_then(|tid| {
                accounts
                    .iter()
                    .find(|a| !a.browser_tracker_id.is_empty() && a.browser_tracker_id == tid)
            });

            let memory_mb = read_process_working_set_mb(pid);
            let (hwnd, title, rect) = match win_info {
                Some((h, t, r)) => (h.0 as isize, t.clone(), Some(r.clone())),
                None => (0, "Roblox (Loading...)".to_string(), None),
            };

            results.push(RunningInstance {
                pid,
                hwnd,
                window_title: title,
                memory_mb,
                tracker_id,
                account_id: matched.map(|a| a.id.clone()),
                username: matched.map(|a| a.username.clone()),
                rect,
                command_line_present: cmd.is_some(),
            });
        }
        results.sort_by_key(|r| r.pid);
        results
    }
}

/// Close any existing `RobloxPlayerBeta.exe` processes matching a specific `BrowserTrackerID`.
pub fn close_instances_by_tracker(tracker_id: &str) -> usize {
    if tracker_id.is_empty() {
        return 0;
    }
    #[cfg(windows)]
    {
        let mut closed = 0;
        for pid in find_process_ids_by_name("RobloxPlayerBeta.exe") {
            if let Some(cmd) = read_process_command_line(pid) {
                if let Some(cap) = tracker_regex().captures(&cmd) {
                    if cap.get(1).map(|m| m.as_str()) == Some(tracker_id) {
                        if kill_process(pid).is_ok() {
                            closed += 1;
                        }
                    }
                }
            }
        }
        closed
    }
    #[cfg(not(windows))]
    {
        0
    }
}

pub fn kill_process(pid: u32) -> Result<()> {
    #[cfg(windows)]
    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, false, pid)
            .map_err(|e| anyhow!("OpenProcess({pid}) failed: {e}"))?;
        let res = TerminateProcess(handle, 1);
        let _ = CloseHandle(handle);
        res.map_err(|e| anyhow!("TerminateProcess({pid}) failed: {e}"))?;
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
            let mut reply_buf = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + send_data.len() + 16];
            let count = IcmpSendEcho(
                handle,
                ip_u32,
                send_data.as_ptr() as *const _,
                send_data.len() as u16,
                None,
                reply_buf.as_mut_ptr() as *mut _,
                reply_buf.len() as u32,
                timeout_ms,
            );
            let _ = IcmpCloseHandle(handle);
            if count > 0 {
                let reply = &*(reply_buf.as_ptr() as *const ICMP_ECHO_REPLY);
                if reply.Status == 0 {
                    return Some(reply.RoundTripTime);
                }
            }
            None
        }
    }
}

#[cfg(windows)]
fn find_process_ids_by_name(target_exe: &str) -> Vec<u32> {
    let mut pids = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return pids;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..end]);
                if name.eq_ignore_ascii_case(target_exe) {
                    pids.push(entry.th32ProcessID);
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    pids
}

#[cfg(windows)]
fn read_process_working_set_mb(pid: u32) -> u64 {
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid) else {
            return 0;
        };
        let mut pmc = PROCESS_MEMORY_COUNTERS::default();
        let mb = if GetProcessMemoryInfo(
            handle,
            &mut pmc,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
        .is_ok()
        {
            (pmc.WorkingSetSize as u64) / (1024 * 1024)
        } else {
            0
        };
        let _ = CloseHandle(handle);
        mb
    }
}

#[cfg(windows)]
fn read_process_command_line(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid).ok()?;
        let mut pbi = PROCESS_BASIC_INFORMATION::default();
        let mut ret_len = 0u32;
        let status = NtQueryInformationProcess(
            handle,
            ProcessBasicInformation,
            &mut pbi as *mut _ as *mut _,
            std::mem::size_of::<PROCESS_BASIC_INFORMATION>() as u32,
            &mut ret_len,
        );
        if status.is_err() || pbi.PebBaseAddress.is_null() {
            let _ = CloseHandle(handle);
            return None;
        }

        let mut peb = PEB::default();
        if ReadProcessMemory(
            handle,
            pbi.PebBaseAddress as *const _,
            &mut peb as *mut _ as *mut _,
            std::mem::size_of::<PEB>(),
            None,
        )
        .is_err()
            || peb.ProcessParameters.is_null()
        {
            let _ = CloseHandle(handle);
            return None;
        }

        let mut params = RTL_USER_PROCESS_PARAMETERS::default();
        if ReadProcessMemory(
            handle,
            peb.ProcessParameters as *const _,
            &mut params as *mut _ as *mut _,
            std::mem::size_of::<RTL_USER_PROCESS_PARAMETERS>(),
            None,
        )
        .is_err()
        {
            let _ = CloseHandle(handle);
            return None;
        }

        let byte_len = params.CommandLine.Length as usize;
        if byte_len == 0 || byte_len > 32_768 || params.CommandLine.Buffer == PWSTR::null() {
            let _ = CloseHandle(handle);
            return None;
        }

        let mut wide = vec![0u16; byte_len / 2];
        let ok = ReadProcessMemory(
            handle,
            params.CommandLine.Buffer.0 as *const _,
            wide.as_mut_ptr() as *mut _,
            byte_len,
            None,
        )
        .is_ok();
        let _ = CloseHandle(handle);

        if ok {
            Some(String::from_utf16_lossy(&wide))
        } else {
            None
        }
    }
}

#[cfg(windows)]
fn collect_visible_windows_by_pid() -> HashMap<u32, (HWND, String, WindowGeometry)> {
    let mut map: HashMap<u32, (HWND, String, WindowGeometry)> = HashMap::new();

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return BOOL(1);
        }
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w < 100 || h < 80 {
            return BOOL(1);
        }

        let title_len = GetWindowTextLengthW(hwnd);
        let title = if title_len > 0 && title_len < 512 {
            let mut buf = vec![0u16; (title_len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            String::from_utf16_lossy(&buf[..copied as usize])
        } else {
            String::new()
        };

        let map = &mut *(lparam.0 as *mut HashMap<u32, (HWND, String, WindowGeometry)>);
        let geom = WindowGeometry {
            x: rect.left,
            y: rect.top,
            width: w,
            height: h,
        };
        // Prefer larger main window per PID
        let replace = map
            .get(&pid)
            .map(|(_, _, old)| (w * h) > (old.width * old.height))
            .unwrap_or(true);
        if replace {
            map.insert(pid, (hwnd, title, geom));
        }
        BOOL(1)
    }

    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut map as *mut _ as isize));
    }
    map
}
