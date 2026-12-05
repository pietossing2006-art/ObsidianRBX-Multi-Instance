use crate::models::{
    AppSettings, DiagnosticsExportResult, IntegrityFileStatus, IntegrityReport, LogFileContent,
    SystemTelemetrySnapshot, ThemeDescriptor,
};
use crate::vault::ProgramLayout;
use anyhow::{bail, Context, Result};
use chrono::Utc;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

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
#[derive(Clone)]
struct GuardDllBindings {
    abi_version: String,
    f_tot: extern "C" fn() -> u64,
    f_avail: extern "C" fn() -> u64,
    f_cores: extern "C" fn() -> u32,
    f_rbx: extern "C" fn() -> u32,
}

#[cfg(windows)]
enum GuardDllState {
    Loaded(GuardDllBindings),
    Unavailable(Instant),
}

#[cfg(windows)]
struct GuardDllCacheEntry {
    path: PathBuf,
    state: GuardDllState,
}

#[cfg(windows)]
static GUARD_DLL_CACHE: OnceLock<Mutex<Option<GuardDllCacheEntry>>> = OnceLock::new();
#[cfg(windows)]
const GUARD_DLL_RETRY_INTERVAL: Duration = Duration::from_secs(60);

#[cfg(windows)]
fn load_guard_dll_bindings(dll_path: &Path) -> Option<GuardDllBindings> {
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
        let res = (|| -> Option<GuardDllBindings> {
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
            let abi_version = format!("{}.{}.{}", (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
            Some(GuardDllBindings {
                abi_version,
                f_tot,
                f_avail,
                f_cores,
                f_rbx,
            })
        })();
        if res.is_none() {
            let _ = FreeLibrary(module);
        }
        // On success, keep the loaded module resident for the process lifetime so cached
        // function pointers stay valid and we avoid repeated LoadLibraryW/FreeLibrary overhead.
        res
    }
}

#[cfg(windows)]
fn query_guard_dll(dll_path: &Path) -> Option<(String, u64, u64, u32, u32)> {
    let cache = GUARD_DLL_CACHE.get_or_init(|| Mutex::new(None));
    let bindings = {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        let cached = match guard.as_ref() {
            Some(entry) if entry.path == dll_path => match &entry.state {
                GuardDllState::Loaded(b) => Some(Some(b.clone())),
                GuardDllState::Unavailable(ts) if ts.elapsed() < GUARD_DLL_RETRY_INTERVAL => {
                    Some(None)
                }
                GuardDllState::Unavailable(_) => None,
            },
            _ => None,
        };
        if let Some(hit) = cached {
            hit
        } else {
            let loaded = load_guard_dll_bindings(dll_path);
            let state = match &loaded {
                Some(b) => GuardDllState::Loaded(b.clone()),
                None => GuardDllState::Unavailable(Instant::now()),
            };
            *guard = Some(GuardDllCacheEntry {
                path: dll_path.to_path_buf(),
                state,
            });
            loaded
        }
    }?;

    Some((
        bindings.abi_version,
        (bindings.f_tot)(),
        (bindings.f_avail)(),
        (bindings.f_cores)(),
        (bindings.f_rbx)(),
    ))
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
    static CPU_CORES: OnceLock<u32> = OnceLock::new();
    let cores = *CPU_CORES.get_or_init(|| unsafe {
        let mut info = SYSTEM_INFO::default();
        GetSystemInfo(&mut info);
        info.dwNumberOfProcessors
    });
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
        (tot, avail, cores)
    }
}

#[cfg(not(windows))]
fn fallback_system_metrics() -> (u64, u64, u32) {
    (0, 0, 1)
}

struct FootprintCacheEntry {
    root_dir: PathBuf,
    computed_at: Instant,
    files: usize,
    bytes: u64,
}

static FOOTPRINT_CACHE: OnceLock<Mutex<Option<FootprintCacheEntry>>> = OnceLock::new();
const FOOTPRINT_CACHE_TTL: Duration = Duration::from_secs(60);

fn count_files_and_bytes(dir: &Path, skip_dir: &Path) -> (usize, u64) {
    let mut files = 0usize;
    let mut bytes = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_file() {
                files += 1;
                bytes += entry.metadata().map(|m| m.len()).unwrap_or(0);
            } else if ft.is_dir() {
                let p = entry.path();
                if p == skip_dir {
                    continue;
                }
                let (sf, sb) = count_files_and_bytes(&p, skip_dir);
                files += sf;
                bytes += sb;
            }
        }
    }
    (files, bytes)
}

fn cached_install_footprint(layout: &ProgramLayout) -> (usize, u64) {
    let cache = FOOTPRINT_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.as_ref() {
            if entry.root_dir == layout.root_dir
                && entry.computed_at.elapsed() < FOOTPRINT_CACHE_TTL
            {
                return (entry.files, entry.bytes);
            }
        }
    }
    // Skip volatile Chromium cache\WebView2 shards so telemetry never churns disk I/O
    // walking hundreds/thousands of locked browser cache files.
    let webview_cache = layout.cache_dir.join("WebView2");
    let (files, bytes) = count_files_and_bytes(&layout.root_dir, &webview_cache);
    {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(FootprintCacheEntry {
            root_dir: layout.root_dir.clone(),
            computed_at: Instant::now(),
            files,
            bytes,
        });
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

    let (install_files, install_bytes) = cached_install_footprint(layout);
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
    let want_lines = max_lines.max(20);
    let mut file = File::open(&path)?;
    let size_bytes = file.metadata()?.len();

    // Tail-seek large log files so reading the last N lines is O(1) memory & I/O.
    let tail_budget = ((want_lines as u64).saturating_mul(512)).clamp(64 * 1024, 512 * 1024);
    let seeked = size_bytes > tail_budget;
    let mut buf = Vec::with_capacity(size_bytes.min(tail_budget) as usize);
    if seeked {
        file.seek(SeekFrom::Start(size_bytes - tail_budget))?;
    }
    file.read_to_end(&mut buf)?;

    let raw = String::from_utf8_lossy(&buf);
    let slice = if seeked {
        raw.split_once('\n').map(|(_, rest)| rest).unwrap_or(&raw)
    } else {
        raw.as_ref()
    };
    let line_refs: Vec<&str> = slice.lines().collect();
    let start = line_refs.len().saturating_sub(want_lines);
    let lines: Vec<String> = line_refs[start..]
        .iter()
        .map(|s| (*s).to_string())
        .collect();

    Ok(LogFileContent {
        name: safe_name.to_string(),
        path: path.to_string_lossy().to_string(),
        lines,
        size_bytes,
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
        match hash_file_sha256(&full) {
            Ok(actual) => {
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

fn hash_file_sha256(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use uuid::Uuid;

    fn make_temp_layout() -> ProgramLayout {
        let root = std::env::temp_dir().join(format!("obsidian_perf_test_{}", Uuid::new_v4()));
        let layout = ProgramLayout {
            bin_dir: root.join("bin"),
            native_dir: root.join("native"),
            vault_dir: root.join("vault"),
            config_dir: root.join("config"),
            squads_dir: root.join("squads"),
            backups_dir: root.join("backups"),
            logs_dir: root.join("logs"),
            cache_dir: root.join("cache"),
            updates_dir: root.join("updates"),
            resources_dir: root.join("resources"),
            themes_dir: root.join("themes"),
            sounds_dir: root.join("sounds"),
            profiles_dir: root.join("profiles"),
            docs_dir: root.join("docs"),
            diagnostics_dir: root.join("diagnostics"),
            root_dir: root,
            is_installed_mode: false,
        };
        fs::create_dir_all(&layout.logs_dir).unwrap();
        fs::create_dir_all(layout.cache_dir.join("WebView2").join("EBWebView")).unwrap();
        layout
    }

    #[test]
    fn footprint_walk_skips_webview2_cache() {
        let layout = make_temp_layout();
        fs::write(layout.logs_dir.join("obsidian.log"), b"hello").unwrap();
        fs::write(
            layout
                .cache_dir
                .join("WebView2")
                .join("EBWebView")
                .join("huge.cache"),
            vec![0u8; 4096],
        )
        .unwrap();

        let skip = layout.cache_dir.join("WebView2");
        let (files, bytes) = count_files_and_bytes(&layout.root_dir, &skip);
        assert_eq!(files, 1);
        assert_eq!(bytes, 5);

        let _ = fs::remove_dir_all(&layout.root_dir);
    }

    #[test]
    fn read_log_file_tail_seeks_large_log_cleanly() {
        let layout = make_temp_layout();
        let log_path = layout.logs_dir.join("obsidian.log");
        {
            let mut f = File::create(&log_path).unwrap();
            for i in 0..3000 {
                writeln!(f, "2026-01-01 [INFO] line-{i:04} padding-payload-0123456789abcdef").unwrap();
            }
        }
        let res = read_log_file(&layout, "obsidian", 25).unwrap();
        assert_eq!(res.lines.len(), 25);
        assert!(res.lines.first().unwrap().contains("line-2975"));
        assert!(res.lines.last().unwrap().contains("line-2999"));
        assert!(res.size_bytes > 100_000);

        let _ = fs::remove_dir_all(&layout.root_dir);
    }

    #[test]
    fn streaming_sha256_matches_digest() {
        let layout = make_temp_layout();
        let fpath = layout.root_dir.join("sample.bin");
        let data: Vec<u8> = (0..150_000usize).map(|i| (i % 251) as u8).collect();
        fs::write(&fpath, &data).unwrap();

        let expected = hex::encode(Sha256::digest(&data));
        let actual = hash_file_sha256(&fpath).unwrap();
        assert_eq!(actual, expected);

        let _ = fs::remove_dir_all(&layout.root_dir);
    }
}
