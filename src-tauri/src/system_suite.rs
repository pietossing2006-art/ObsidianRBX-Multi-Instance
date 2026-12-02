use crate::models::{
    AppSettings, DiagnosticsExportResult, IntegrityFileStatus, IntegrityReport, LogFileContent,
    SystemTelemetrySnapshot, ThemeDescriptor,
};
use crate::vault::ProgramLayout;
use anyhow::{bail, Context, Result};
use chrono::Utc;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;
use std::process::Command;

/// Default built-in themes written to `<install_dir>/themes/*.json` if missing.
pub fn builtin_themes() -> Vec<ThemeDescriptor> {
    vec![
        ThemeDescriptor {
            id: "obsidian-amethyst".into(),
            name: "Obsidian Amethyst".into(),
            description: "Signature deep obsidian glass with royal violet & sapphire glow.".into(),
            accent_primary: "#7c3aed".into(),
            accent_secondary: "#6366f1".into(),
            accent_glow: "rgba(124, 58, 237, 0.18)".into(),
            accent_glow_secondary: "rgba(14, 165, 233, 0.09)".into(),
            surface_bg: "#08080d".into(),
        },
        ThemeDescriptor {
            id: "midnight-cobalt".into(),
            name: "Midnight Cobalt".into(),
            description: "Tactical deep sapphire and arctic cyan command telemetry palette.".into(),
            accent_primary: "#2563eb".into(),
            accent_secondary: "#0ea5e9".into(),
            accent_glow: "rgba(37, 99, 235, 0.20)".into(),
            accent_glow_secondary: "rgba(6, 182, 212, 0.10)".into(),
            surface_bg: "#07090f".into(),
        },
        ThemeDescriptor {
            id: "emerald-matrix".into(),
            name: "Emerald Matrix".into(),
            description: "Stealth carbon console accented with crisp jade & teal telemetry.".into(),
            accent_primary: "#059669".into(),
            accent_secondary: "#14b8a6".into(),
            accent_glow: "rgba(16, 185, 129, 0.17)".into(),
            accent_glow_secondary: "rgba(20, 184, 166, 0.09)".into(),
            surface_bg: "#070c0b".into(),
        },
        ThemeDescriptor {
            id: "crimson-carbon".into(),
            name: "Crimson Carbon".into(),
            description: "High-contrast obsidian slate with molten ruby & amber highlights.".into(),
            accent_primary: "#e11d48".into(),
            accent_secondary: "#f97316".into(),
            accent_glow: "rgba(225, 29, 72, 0.17)".into(),
            accent_glow_secondary: "rgba(249, 115, 22, 0.08)".into(),
            surface_bg: "#0c080a".into(),
        },
    ]
}

/// Load available themes from `<install_dir>/themes/*.json`, seeding built-in themes if missing.
pub fn list_themes(layout: &ProgramLayout) -> Vec<ThemeDescriptor> {
    let builtins = builtin_themes();
    for theme in &builtins {
        let p = layout.themes_dir.join(format!("{}.json", theme.id));
        if !p.exists() {
            if let Ok(json) = serde_json::to_string_pretty(theme) {
                let _ = fs::write(&p, json);
            }
        }
    }

    let mut loaded: Vec<ThemeDescriptor> = Vec::new();
    if let Ok(entries) = fs::read_dir(&layout.themes_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(t) = serde_json::from_str::<ThemeDescriptor>(&raw) {
                        loaded.push(t);
                    }
                }
            }
        }
    }

    if loaded.is_empty() {
        return builtins;
    }

    // Keep default Obsidian Amethyst first, then alphabetical
    loaded.sort_by(|a, b| {
        let a_def = a.id == "obsidian-amethyst";
        let b_def = b.id == "obsidian-amethyst";
        b_def.cmp(&a_def).then_with(|| a.name.cmp(&b.name))
    });
    loaded
}

#[cfg(windows)]
fn query_guard_dll(dll_path: &Path) -> Option<(String, u64, u64, u32, u32)> {
    use windows::core::{PCSTR, PCWSTR};
    use windows::Win32::Foundation::FreeLibrary;
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    if !dll_path.exists() {
        return None;
    }
    let wide: Vec<u16> = dll_path
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let module = LoadLibraryW(PCWSTR(wide.as_ptr())).ok()?;
        let res = (|| -> Option<(String, u64, u64, u32, u32)> {
            let f_ver: extern "C" fn() -> u32 = std::mem::transmute(
                GetProcAddress(module, PCSTR(b"obsidian_guard_abi_version\0".as_ptr()))?,
            );
            let f_tot: extern "C" fn() -> u64 = std::mem::transmute(
                GetProcAddress(module, PCSTR(b"obsidian_guard_system_ram_mb\0".as_ptr()))?,
            );
            let f_avail: extern "C" fn() -> u64 = std::mem::transmute(
                GetProcAddress(module, PCSTR(b"obsidian_guard_avail_ram_mb\0".as_ptr()))?,
            );
            let f_cores: extern "C" fn() -> u32 = std::mem::transmute(
                GetProcAddress(module, PCSTR(b"obsidian_guard_cpu_cores\0".as_ptr()))?,
            );
            let f_rbx: extern "C" fn() -> u32 = std::mem::transmute(
                GetProcAddress(module, PCSTR(b"obsidian_guard_roblox_count\0".as_ptr()))?,
            );

            let v = f_ver();
            let ver_str = format!("{}.{}.{}", (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
            Some((ver_str, f_tot(), f_avail(), f_cores(), f_rbx()))
        })();
        let _ = FreeLibrary(module);
        res
    }
}

#[cfg(not(windows))]
fn query_guard_dll(_dll_path: &Path) -> Option<(String, u64, u64, u32, u32)> {
    None
}

#[cfg(windows)]
fn fallback_system_metrics() -> (u64, u64, u32) {
    use windows::Win32::System::SystemInformation::{
        GetSystemInfo, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO,
    };
    unsafe {
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        let (tot, avail) = if GlobalMemoryStatusEx(&mut status).is_ok() {
            (
                status.ullTotalPhys / (1024 * 1024),
                status.ullAvailPhys / (1024 * 1024),
            )
        } else {
            (0, 0)
        };
        let mut info = SYSTEM_INFO::default();
        GetSystemInfo(&mut info);
        (tot, avail, info.dwNumberOfProcessors)
    }
}

#[cfg(not(windows))]
fn fallback_system_metrics() -> (u64, u64, u32) {
    (0, 0, 1)
}

fn count_files_and_bytes(dir: &Path) -> (usize, u64) {
    let mut files = 0usize;
    let mut bytes = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                files += 1;
                bytes += p.metadata().map(|m| m.len()).unwrap_or(0);
            } else if p.is_dir() {
                let (sf, sb) = count_files_and_bytes(&p);
                files += sf;
                bytes += sb;
            }
        }
    }
    (files, bytes)
}

pub fn collect_telemetry(layout: &ProgramLayout) -> SystemTelemetrySnapshot {
    let dll_path = layout.native_dir.join("obsidian_guard.dll");
    let cli_path = layout.bin_dir.join("obsidian-cli.exe");

    let (guard_dll_loaded, guard_dll_version, total_ram, avail_ram, cpu_cores, roblox_count) =
        if let Some((ver, tot, avail, cores, rbx)) = query_guard_dll(&dll_path) {
            (true, Some(ver), tot, avail, cores, rbx)
        } else {
            let (tot, avail, cores) = fallback_system_metrics();
            (false, None, tot, avail, cores, 0)
        };

    let (install_files, install_bytes) = count_files_and_bytes(&layout.root_dir);
    let ram_used_pct = if total_ram > 0 {
        (((total_ram.saturating_sub(avail_ram)) * 100) / total_ram) as u8
    } else {
        0
    };

    SystemTelemetrySnapshot {
        install_mode: if layout.is_installed_mode {
            "installed".to_string()
        } else {
            "workspace".to_string()
        },
        install_root: layout.root_dir.to_string_lossy().to_string(),
        webview_cache_dir: layout
            .cache_dir
            .join("WebView2")
            .to_string_lossy()
            .to_string(),
        guard_dll_loaded,
        guard_dll_version,
        cli_present: cli_path.exists(),
        system_ram_total_mb: total_ram,
        system_ram_avail_mb: avail_ram,
        system_ram_used_pct: ram_used_pct,
        cpu_cores,
        roblox_process_count: roblox_count,
        installed_file_count: install_files,
        installed_total_mb: (install_bytes as f64 / 1_048_576.0 * 10.0).round() / 10.0,
    }
}

pub fn read_log_file(layout: &ProgramLayout, name: &str, max_lines: usize) -> Result<LogFileContent> {
    let safe_name = match name {
        "obsidian" | "obsidian.log" => "obsidian.log",
        "watchdog" | "watchdog.log" => "watchdog.log",
        "install" | "install.log" => "install.log",
        _ => bail!("Unknown log file `{name}`"),
    };
    let path = layout.logs_dir.join(safe_name);
    if !path.exists() {
        return Ok(LogFileContent {
            name: safe_name.to_string(),
            path: path.to_string_lossy().to_string(),
            lines: Vec::new(),
            size_bytes: 0,
        });
    }
    let meta = fs::metadata(&path)?;
    let raw = fs::read_to_string(&path).unwrap_or_default();
    let all_lines: Vec<String> = raw.lines().map(String::from).collect();
    let start = all_lines.len().saturating_sub(max_lines.max(20));
    Ok(LogFileContent {
        name: safe_name.to_string(),
        path: path.to_string_lossy().to_string(),
        lines: all_lines[start..].to_vec(),
        size_bytes: meta.len(),
    })
}

pub fn verify_integrity(layout: &ProgramLayout) -> IntegrityReport {
    let manifest_path = layout.root_dir.join("integrity-manifest.json");
    let Ok(raw) = fs::read_to_string(&manifest_path) else {
        return IntegrityReport {
            manifest_present: false,
            verified_count: 0,
            issue_count: 0,
            files: Vec::new(),
        };
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return IntegrityReport {
            manifest_present: true,
            verified_count: 0,
            issue_count: 1,
            files: Vec::new(),
        };
    };
    let Some(map) = val["files"].as_object() else {
        return IntegrityReport {
            manifest_present: true,
            verified_count: 0,
            issue_count: 1,
            files: Vec::new(),
        };
    };

    let mut verified_count = 0usize;
    let mut issue_count = 0usize;
    let mut files = Vec::new();

    for (rel, exp_v) in map {
        let expected = exp_v.as_str().unwrap_or("").to_string();
        let full = layout.root_dir.join(rel);
        if !full.exists() {
            issue_count += 1;
            files.push(IntegrityFileStatus {
                path: rel.clone(),
                status: "missing".into(),
                expected_short: expected.chars().take(12).collect(),
                actual_short: None,
            });
            continue;
        }
        match fs::read(&full) {
            Ok(bytes) => {
                let actual = hex::encode(Sha256::digest(&bytes));
                let ok = actual.eq_ignore_ascii_case(&expected);
                if ok {
                    verified_count += 1;
                } else {
                    issue_count += 1;
                }
                files.push(IntegrityFileStatus {
                    path: rel.clone(),
                    status: if ok { "verified".into() } else { "mismatch".into() },
                    expected_short: expected.chars().take(12).collect(),
                    actual_short: Some(actual.chars().take(12).collect()),
                });
            }
            Err(_) => {
                issue_count += 1;
                files.push(IntegrityFileStatus {
                    path: rel.clone(),
                    status: "error".into(),
                    expected_short: expected.chars().take(12).collect(),
                    actual_short: None,
                });
            }
        }
    }

    files.sort_by(|a, b| a.path.cmp(&b.path));
    IntegrityReport {
        manifest_present: true,
        verified_count,
        issue_count,
        files,
    }
}

pub fn export_diagnostics(
    layout: &ProgramLayout,
    settings: &AppSettings,
) -> Result<DiagnosticsExportResult> {
    fs::create_dir_all(&layout.diagnostics_dir)?;
    let stamp = Utc::now().format("%Y%m%d_%H%M%S");
    let out_path = layout
        .diagnostics_dir
        .join(format!("diagnostics-{stamp}.json"));

    let telemetry = collect_telemetry(layout);
    let integrity = verify_integrity(layout);
    let obsidian_log = read_log_file(layout, "obsidian.log", 80).ok();
    let watchdog_log = read_log_file(layout, "watchdog.log", 80).ok();

    let bundle = serde_json::json!({
        "generatedAt": Utc::now().to_rfc3339(),
        "appVersion": crate::updater::CURRENT_VERSION,
        "telemetry": telemetry,
        "integrity": integrity,
        "settingsSummary": {
            "multiRoblox": settings.multi_roblox,
            "cookieLock773": settings.cookie_lock_773,
            "minimizeToTray": settings.minimize_to_tray,
            "tileHotkey": settings.tile_hotkey,
            "themeId": settings.theme_id,
            "soundEffects": settings.enable_sound_effects,
            "watchdogEnabled": settings.watchdog.enabled,
            "localApiEnabled": settings.local_api.enabled,
        },
        "recentObsidianLog": obsidian_log.map(|l| l.lines).unwrap_or_default(),
        "recentWatchdogLog": watchdog_log.map(|l| l.lines).unwrap_or_default(),
    });

    let json = serde_json::to_string_pretty(&bundle)?;
    fs::write(&out_path, &json).context("Failed to write diagnostics bundle")?;

    Ok(DiagnosticsExportResult {
        path: out_path.to_string_lossy().to_string(),
        size_bytes: json.len() as u64,
    })
}

pub fn open_program_folder(layout: &ProgramLayout, subfolder: Option<&str>) -> Result<String> {
    let target = match subfolder.unwrap_or("") {
        "" => layout.root_dir.clone(),
        "vault" => layout.vault_dir.clone(),
        "config" => layout.config_dir.clone(),
        "logs" => layout.logs_dir.clone(),
        "backups" => layout.backups_dir.clone(),
        "themes" => layout.themes_dir.clone(),
        "diagnostics" => layout.diagnostics_dir.clone(),
        "docs" => layout.docs_dir.clone(),
        _ => layout.root_dir.clone(),
    };
    fs::create_dir_all(&target)?;
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(&target)
            .spawn()
            .context("Failed to open Windows Explorer")?;
    }
    Ok(target.to_string_lossy().to_string())
}

#[cfg(windows)]
pub fn play_sound_cue(layout: &ProgramLayout, cue: &str) {
    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_FILENAME, SND_NODEFAULT};

    let filename = match cue {
        "launch" => "launch.wav",
        "rejoin" => "rejoin.wav",
        "alert" => "alert.wav",
        _ => return,
    };
    let path = layout.sounds_dir.join(filename);
    if !path.exists() {
        return;
    }
    let wide: Vec<u16> = path
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let _ = PlaySoundW(
            PCWSTR(wide.as_ptr()),
            None,
            SND_FILENAME | SND_ASYNC | SND_NODEFAULT,
        );
    }
}

#[cfg(not(windows))]
pub fn play_sound_cue(_layout: &ProgramLayout, _cue: &str) {}
