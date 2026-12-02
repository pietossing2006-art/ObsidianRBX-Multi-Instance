use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn resolve_install_root() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(bin_dir) = exe.parent() {
            // Typical layout: <InstallDir>\bin\obsidian-cli.exe
            if let Some(parent) = bin_dir.parent() {
                if parent.join("app-manifest.json").exists() || parent.join("ObsidianRBX.exe").exists() {
                    return parent.to_path_buf();
                }
            }
            if bin_dir.join("app-manifest.json").exists() {
                return bin_dir.to_path_buf();
            }
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let def = PathBuf::from(local).join("Programs").join("ObsidianRBX");
        if def.exists() {
            return def;
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("read error: {e}"))?;
    Ok(hex::encode(Sha256::digest(&bytes)))
}

#[cfg(windows)]
fn list_roblox_pids() -> Vec<(u32, u64)> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case("RobloxPlayerBeta.exe") {
                    let mut mem_mb = 0u64;
                    if let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry.th32ProcessID) {
                        let mut pmc = PROCESS_MEMORY_COUNTERS::default();
                        if GetProcessMemoryInfo(
                            h,
                            &mut pmc,
                            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                        )
                        .is_ok()
                        {
                            mem_mb = (pmc.WorkingSetSize as u64) / (1024 * 1024);
                        }
                        let _ = CloseHandle(h);
                    }
                    out.push((entry.th32ProcessID, mem_mb));
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    out
}

#[cfg(not(windows))]
fn list_roblox_pids() -> Vec<(u32, u64)> {
    Vec::new()
}

#[cfg(windows)]
fn tile_roblox_windows(cols_override: Option<usize>) -> usize {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, IsWindowVisible, MoveWindow, ShowWindow,
        SystemParametersInfoW, SPI_GETWORKAREA, SW_RESTORE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    };

    let pids: Vec<u32> = list_roblox_pids().into_iter().map(|(p, _)| p).collect();
    if pids.is_empty() {
        return 0;
    }

    struct Ctx {
        pids: Vec<u32>,
        hwnds: Vec<isize>,
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if IsWindowVisible(hwnd).as_bool() {
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if ctx.pids.contains(&pid) {
                ctx.hwnds.push(hwnd.0 as isize);
            }
        }
        BOOL(1)
    }

    let mut ctx = Ctx {
        pids,
        hwnds: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(enum_cb), LPARAM(&mut ctx as *mut Ctx as isize));
    }

    let count = ctx.hwnds.len();
    if count == 0 {
        return 0;
    }

    let mut work = RECT {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1040,
    };
    unsafe {
        let _ = SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some(&mut work as *mut RECT as *mut _),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        );
    }

    let cols = cols_override
        .unwrap_or_else(|| (count as f64).sqrt().ceil() as usize)
        .max(1);
    let rows = (count + cols - 1) / cols;
    let gap = 6;
    let cell_w = ((work.right - work.left) - gap * (cols as i32 + 1)) / cols as i32;
    let cell_h = ((work.bottom - work.top) - gap * (rows as i32 + 1)) / rows as i32;

    for (idx, h) in ctx.hwnds.iter().enumerate() {
        let r = idx / cols;
        let c = idx % cols;
        let x = work.left + gap + (c as i32) * (cell_w + gap);
        let y = work.top + gap + (r as i32) * (cell_h + gap);
        let hwnd = HWND(*h as *mut _);
        unsafe {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = MoveWindow(hwnd, x, y, cell_w.max(320), cell_h.max(240), true);
        }
    }
    count
}

#[cfg(not(windows))]
fn tile_roblox_windows(_cols_override: Option<usize>) -> usize {
    0
}

fn cmd_status(root: &Path) {
    println!("ObsidianRBX CLI v{VERSION}");
    println!("Install Root : {}", root.display());
    let manifest_path = root.join("app-manifest.json");
    if let Ok(raw) = fs::read_to_string(&manifest_path) {
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            println!("App Version  : v{}", v["version"].as_str().unwrap_or("?"));
            println!("Install Mode : {}", v["installMode"].as_str().unwrap_or("?"));
            println!("Installed At : {}", v["installedAt"].as_str().unwrap_or("?"));
        }
    } else {
        println!("App Manifest : Not found (workspace mode)");
    }
    let dll_ok = root.join("native").join("obsidian_guard.dll").exists();
    let vault_ok = root.join("vault").join("vault.orb").exists();
    let procs = list_roblox_pids();
    let total_mb: u64 = procs.iter().map(|(_, m)| *m).sum();
    println!("Guard DLL    : {}", if dll_ok { "Present (native\\obsidian_guard.dll)" } else { "Missing" });
    println!("Vault File   : {}", if vault_ok { "Present (vault\\vault.orb)" } else { "Not initialized yet" });
    println!("Roblox Procs : {} running ({total_mb} MB RAM)", procs.len());
}

fn cmd_doctor(root: &Path) {
    println!("ObsidianRBX Integrity Doctor v{VERSION}");
    println!("Scanning installation at: {}\n", root.display());

    let integrity_path = root.join("integrity-manifest.json");
    let Ok(raw) = fs::read_to_string(&integrity_path) else {
        println!("[WARN] integrity-manifest.json not found in {}", root.display());
        return;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        println!("[FAIL] integrity-manifest.json is malformed JSON");
        return;
    };
    let Some(files) = val["files"].as_object() else {
        println!("[FAIL] integrity-manifest.json missing `files` map");
        return;
    };

    let mut ok_count = 0usize;
    let mut fail_count = 0usize;
    for (rel, expected_val) in files {
        let expected = expected_val.as_str().unwrap_or("");
        let full = root.join(rel);
        if !full.exists() {
            println!("  [MISS] {rel}");
            fail_count += 1;
            continue;
        }
        match sha256_file(&full) {
            Ok(actual) if actual.eq_ignore_ascii_case(expected) => {
                println!("  [ OK ] {rel} ({})", &actual[..12]);
                ok_count += 1;
            }
            Ok(actual) => {
                println!("  [DIFF] {rel} (expected {}, got {})", &expected[..12.min(expected.len())], &actual[..12]);
                fail_count += 1;
            }
            Err(e) => {
                println!("  [ERR ] {rel}: {e}");
                fail_count += 1;
            }
        }
    }
    println!("\nSummary: {ok_count} verified, {fail_count} issue(s).");
    if fail_count > 0 {
        std::process::exit(1);
    }
}

fn print_help() {
    println!("ObsidianRBX Companion CLI v{VERSION}");
    println!();
    println!("Usage:");
    println!("  obsidian-cli status         Show installation info, native DLL & running Roblox count");
    println!("  obsidian-cli instances      List running RobloxPlayerBeta.exe PIDs and RAM usage");
    println!("  obsidian-cli tile [cols]    Auto-tile all active Roblox windows into a clean grid");
    println!("  obsidian-cli doctor         Verify SHA-256 integrity of every installed program file");
    println!("  obsidian-cli open-dir       Open the ObsidianRBX installation directory in Explorer");
    println!("  obsidian-cli version        Print CLI version");
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let root = resolve_install_root();

    match args.first().map(|s| s.as_str()) {
        Some("version") | Some("--version") | Some("-v") => println!("obsidian-cli {VERSION}"),
        Some("status") => cmd_status(&root),
        Some("instances") => {
            let procs = list_roblox_pids();
            if procs.is_empty() {
                println!("No active RobloxPlayerBeta.exe instances found.");
            } else {
                println!("Active Roblox instances ({}):", procs.len());
                for (pid, mem) in procs {
                    println!("  PID {:<8} {:>6} MB", pid, mem);
                }
            }
        }
        Some("tile") => {
            let cols = args.get(1).and_then(|s| s.parse::<usize>().ok());
            let moved = tile_roblox_windows(cols);
            println!("Tiled {moved} active Roblox window(s).");
        }
        Some("doctor") => cmd_doctor(&root),
        Some("open-dir") => {
            let _ = Command::new("explorer.exe").arg(&root).spawn();
            println!("Opened {}", root.display());
        }
        _ => print_help(),
    }
}
