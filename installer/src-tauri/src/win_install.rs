use anyhow::{anyhow, bail, Context, Result};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const APP_NAME: &str = "ObsidianRBX";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const PUBLISHER: &str = "ObsidianRBX";
pub const REPO_URL: &str = "https://github.com/pietossing2006-art/ObsidianRBX-Multi-Instance";
pub const PAYLOAD_SHA256: &str = env!("OBSIDIAN_PAYLOAD_SHA256");
pub const PAYLOAD_RAW_SIZE: &str = env!("OBSIDIAN_PAYLOAD_RAW_SIZE");
pub const PAYLOAD_GZ_SIZE: &str = env!("OBSIDIAN_PAYLOAD_GZ_SIZE");
pub const EMBEDDED_PAYLOAD_GZ: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/obsidian-rbx.exe.gz"));
pub const EMBEDDED_ICON_ICO: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/icon.ico"));
pub const EMBEDDED_LOGO_PNG: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/logo.png"));

fn utc_now_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let hour = sod / 3_600;
    let minute = (sod % 3_600) / 60;
    let second = sod % 60;
    // Howard Hinnant civil-from-days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightInfo {
    pub app_name: String,
    pub version: String,
    pub default_install_dir: String,
    pub existing_install_dir: Option<String>,
    pub existing_version: Option<String>,
    pub uninstall_mode: bool,
    pub webview2_version: Option<String>,
    pub roblox_detected: bool,
    pub legacy_ram_detected: bool,
    pub payload_raw_bytes: u64,
    pub payload_gz_bytes: u64,
    pub payload_sha256_short: String,
    pub free_disk_mb: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallOptions {
    pub install_dir: String,
    pub create_desktop_shortcut: bool,
    pub create_start_menu_shortcut: bool,
    pub register_uninstall: bool,
    pub start_with_windows: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub step: String,
    pub percent: u8,
    pub detail: String,
    pub log_line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSummary {
    pub install_dir: String,
    pub exe_path: String,
    pub installed_bytes: u64,
    pub sha256_verified: bool,
    pub shortcuts_created: Vec<String>,
    pub registered_in_windows: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallSummary {
    pub removed_dir: String,
    pub vault_wiped: bool,
    pub items_removed: Vec<String>,
}

fn emit_progress(app: &AppHandle, percent: u8, step: &str, detail: &str, log_line: &str) {
    let _ = app.emit(
        "installer://progress",
        ProgressEvent {
            step: step.to_string(),
            percent,
            detail: detail.to_string(),
            log_line: log_line.to_string(),
        },
    );
}

pub fn default_install_dir() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        PathBuf::from(local).join("Programs").join(APP_NAME)
    } else {
        PathBuf::from(r"C:\ObsidianRBX")
    }
}

pub fn get_preflight_info(uninstall_mode: bool) -> PreflightInfo {
    let def_dir = default_install_dir();
    let (existing_dir, existing_ver) = detect_existing_install(&def_dir);
    let check_path = existing_dir
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(|| def_dir.clone());

    let raw_bytes = PAYLOAD_RAW_SIZE.parse::<u64>().unwrap_or(0);
    let gz_bytes = PAYLOAD_GZ_SIZE.parse::<u64>().unwrap_or(0);

    PreflightInfo {
        app_name: APP_NAME.to_string(),
        version: APP_VERSION.to_string(),
        default_install_dir: existing_dir
            .clone()
            .unwrap_or_else(|| def_dir.to_string_lossy().to_string()),
        existing_install_dir: existing_dir,
        existing_version: existing_ver,
        uninstall_mode,
        webview2_version: detect_webview2_version(),
        roblox_detected: detect_roblox_installed(),
        legacy_ram_detected: detect_legacy_ram(),
        payload_raw_bytes: raw_bytes,
        payload_gz_bytes: gz_bytes,
        payload_sha256_short: PAYLOAD_SHA256.chars().take(16).collect(),
        free_disk_mb: get_free_disk_mb(&check_path),
    }
}

pub fn execute_install(app: &AppHandle, opts: InstallOptions) -> Result<InstallSummary> {
    let install_dir = PathBuf::from(opts.install_dir.trim());
    if install_dir.as_os_str().is_empty() {
        bail!("Install directory cannot be empty");
    }

    emit_progress(
        app,
        8,
        "Creating program directories",
        &format!("Target: {}", install_dir.display()),
        &format!("[INIT] Creating full program tree under {}", install_dir.display()),
    );
    let subdirs = [
        "backups",
        "cache",
        "config",
        "logs",
        "resources",
        "squads",
        "updates",
        "vault",
    ];
    fs::create_dir_all(&install_dir)
        .with_context(|| format!("Failed to create install folder `{}`", install_dir.display()))?;
    for sub in &subdirs {
        fs::create_dir_all(install_dir.join(sub))
            .with_context(|| format!("Failed to create subfolder `{sub}`"))?;
    }
    std::thread::sleep(Duration::from_millis(140));

    emit_progress(
        app,
        22,
        "Decompressing embedded payload",
        "Unpacking gzip-compressed native Rust runtime...",
        &format!(
            "[UNPACK] Decompressing {:.2} MB compressed payload",
            EMBEDDED_PAYLOAD_GZ.len() as f64 / 1_048_576.0
        ),
    );
    let mut decoder = GzDecoder::new(EMBEDDED_PAYLOAD_GZ);
    let mut exe_bytes = Vec::with_capacity(PAYLOAD_RAW_SIZE.parse().unwrap_or(7_500_000));
    decoder
        .read_to_end(&mut exe_bytes)
        .context("Failed to decompress embedded ObsidianRBX payload")?;

    emit_progress(
        app,
        38,
        "Verifying SHA-256 integrity",
        &format!("Checking digest {}...", &PAYLOAD_SHA256[..16]),
        &format!("[CRYPTO] Verifying SHA-256 == {}", PAYLOAD_SHA256),
    );
    let actual_sha = hex::encode(Sha256::digest(&exe_bytes));
    if actual_sha != PAYLOAD_SHA256 {
        bail!("Payload SHA-256 verification failed! Expected {PAYLOAD_SHA256}, got {actual_sha}");
    }
    std::thread::sleep(Duration::from_millis(140));

    let target_exe = install_dir.join("ObsidianRBX.exe");
    emit_progress(
        app,
        52,
        "Installing ObsidianRBX.exe & uninstaller",
        &format!("Stopping running instances & writing {:.2} MB native executable", exe_bytes.len() as f64 / 1_048_576.0),
        &format!("[WRITE] Stopping any running ObsidianRBX.exe and deploying {}", target_exe.display()),
    );
    close_running_obsidian();
    let tmp_exe = install_dir.join("ObsidianRBX.exe.tmp");
    fs::write(&tmp_exe, &exe_bytes).context("Failed to write temporary executable")?;
    if let Err(e) = fs::rename(&tmp_exe, &target_exe) {
        let _ = fs::remove_file(&tmp_exe);
        bail!("Cannot overwrite ObsidianRBX.exe (close running ObsidianRBX first): {e}");
    }

    // Deploy self as dedicated `uninstall.exe` (and remove legacy `Uninstall ObsidianRBX.exe`)
    let uninstaller_exe = install_dir.join("uninstall.exe");
    let legacy_uninstaller = install_dir.join("Uninstall ObsidianRBX.exe");
    if legacy_uninstaller.exists() {
        let _ = fs::remove_file(&legacy_uninstaller);
    }
    if let Ok(current_exe) = std::env::current_exe() {
        if current_exe != uninstaller_exe {
            let _ = fs::copy(&current_exe, &uninstaller_exe);
        }
    }

    // Deploy resources, default configuration templates, and installation manifest
    emit_progress(
        app,
        66,
        "Deploying resources, presets & manifest",
        "Writing resources/, config/, squads/, and app-manifest.json...",
        "[DEPLOY] Writing resources/icon.ico, resources/logo.png, config templates & app-manifest.json",
    );
    let installed_at = utc_now_iso();
    let icon_path = install_dir.join("resources").join("icon.ico");
    let logo_path = install_dir.join("resources").join("logo.png");
    let readme_path = install_dir.join("resources").join("README.txt");
    fs::write(&icon_path, EMBEDDED_ICON_ICO).context("Failed to write resources/icon.ico")?;
    fs::write(&logo_path, EMBEDDED_LOGO_PNG).context("Failed to write resources/logo.png")?;
    let readme_text = format!(
        "ObsidianRBX v{APP_VERSION}\r\n\
         Modern Native Roblox Multi-Instance & Account Manager\r\n\
         Repository: {REPO_URL}\r\n\r\n\
         Program Directories:\r\n\
           vault\\      - Encrypted account vault (DPAPI or Argon2id + XChaCha20-Poly1305)\r\n\
           config\\     - Application settings, FastFlags templates & local API reference\r\n\
           squads\\     - Saved Launch Squads, favorite games & recent games\r\n\
           backups\\    - Automatic rotating vault backups\r\n\
           logs\\       - Runtime, installer & Auto-Rejoin Watchdog logs\r\n\
           updates\\    - Verified GitHub installer downloads & update history\r\n\
           cache\\      - Local runtime cache\r\n\
           resources\\  - Icons & documentation\r\n\r\n\
         Default Global Hotkey:\r\n\
           Ctrl+Shift+T - Auto-tile all active Roblox windows into a clean grid\r\n"
    );
    let _ = fs::write(&readme_path, readme_text);

    // Curated FastFlags presets & Local API reference under config/
    let ff_presets = serde_json::json!({
        "presets": [
            { "name": "Balanced 120 FPS", "maxFps": 120, "flags": { "DFIntTaskSchedulerTargetFps": 120 } },
            { "name": "Competitive 240 FPS", "maxFps": 240, "flags": { "DFIntTaskSchedulerTargetFps": 240, "FFlagDebugDisableTelemetryV2Event": true } },
            { "name": "Multi-Instance Low CPU (30 FPS)", "maxFps": 30, "flags": { "DFIntTaskSchedulerTargetFps": 30, "FFlagDebugGraphicsDisableDirect3D11": false } },
            { "name": "Unlimited FPS", "maxFps": 9999, "flags": { "DFIntTaskSchedulerTargetFps": 9999 } }
        ]
    });
    let _ = fs::write(
        install_dir.join("config").join("fastflags-presets.json"),
        serde_json::to_string_pretty(&ff_presets).unwrap_or_default(),
    );

    let local_api_doc = serde_json::json!({
        "bind": "127.0.0.1",
        "defaultPort": 7963,
        "authHeader": "X-Obsidian-Token",
        "endpoints": [
            "GET /api/v1/health",
            "GET /api/v1/accounts",
            "POST /api/v1/launch",
            "GET /api/v1/instances"
        ]
    });
    let _ = fs::write(
        install_dir.join("config").join("local-api.json"),
        serde_json::to_string_pretty(&local_api_doc).unwrap_or_default(),
    );

    // Seed empty JSON files only on fresh install (never overwrite user data on upgrade!)
    for rel in [
        "squads/squads.json",
        "squads/favorites.json",
        "squads/recents.json",
        "updates/update-history.json",
    ] {
        let p = install_dir.join(rel);
        if !p.exists() {
            let _ = fs::write(&p, "[]\n");
        }
    }

    // Write official app-manifest.json and install.lock
    let manifest = serde_json::json!({
        "appName": APP_NAME,
        "version": APP_VERSION,
        "publisher": PUBLISHER,
        "repository": REPO_URL,
        "installMode": "installed",
        "installDir": install_dir.to_string_lossy(),
        "executable": "ObsidianRBX.exe",
        "uninstaller": "uninstall.exe",
        "executableSha256": PAYLOAD_SHA256,
        "installedAt": installed_at,
        "directories": subdirs,
    });
    fs::write(
        install_dir.join("app-manifest.json"),
        serde_json::to_string_pretty(&manifest).unwrap_or_default(),
    )
    .context("Failed to write app-manifest.json")?;
    let _ = fs::write(
        install_dir.join("install.lock"),
        format!("mode=installed\nversion={APP_VERSION}\ninstalled_at={installed_at}\n"),
    );

    // Append installation record to logs/install.log
    if let Ok(mut logf) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(install_dir.join("logs").join("install.log"))
    {
        let _ = writeln!(
            logf,
            "[{installed_at}] Installed {APP_NAME} v{APP_VERSION} (sha256={}) to {}",
            &PAYLOAD_SHA256[..16],
            install_dir.display()
        );
    }
    std::thread::sleep(Duration::from_millis(140));

    // Create native Windows COM `.lnk` shortcuts
    let mut shortcuts_created = Vec::new();
    emit_progress(
        app,
        78,
        "Creating Windows Shell shortcuts",
        "Creating Desktop & Start Menu program folder shortcuts...",
        "[SHELL] Writing Windows shortcuts via COM IShellLinkW",
    );

    if opts.create_desktop_shortcut {
        if let Some(desktop) = directories::UserDirs::new().and_then(|u| u.desktop_dir().map(PathBuf::from)) {
            let lnk = desktop.join("ObsidianRBX.lnk");
            create_windows_shortcut(
                &target_exe,
                None,
                &install_dir,
                &icon_path,
                &lnk,
                "ObsidianRBX — Modern Roblox Account & Multi-Instance Manager",
            )?;
            shortcuts_created.push(format!("Desktop ({})", lnk.display()));
        }
    }

    if opts.create_start_menu_shortcut {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let programs = PathBuf::from(appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs");
            // Remove legacy flat shortcut if upgrading from v1.0/v1.1
            let legacy_flat = programs.join("ObsidianRBX.lnk");
            if legacy_flat.exists() {
                let _ = fs::remove_file(&legacy_flat);
            }
            let menu_folder = programs.join("ObsidianRBX");
            let _ = fs::create_dir_all(&menu_folder);
            let app_lnk = menu_folder.join("ObsidianRBX.lnk");
            create_windows_shortcut(
                &target_exe,
                None,
                &install_dir,
                &icon_path,
                &app_lnk,
                "ObsidianRBX — Modern Roblox Account & Multi-Instance Manager",
            )?;
            let uninst_lnk = menu_folder.join("Uninstall ObsidianRBX.lnk");
            let _ = create_windows_shortcut(
                &uninstaller_exe,
                Some("--uninstall"),
                &install_dir,
                &icon_path,
                &uninst_lnk,
                "Uninstall ObsidianRBX",
            );
            shortcuts_created.push(format!("Start Menu ({})", menu_folder.display()));
        }
    }
    std::thread::sleep(Duration::from_millis(140));

    // Registry Apps & Features + URL Protocol + Optional Startup
    let mut registered_in_windows = false;
    if opts.register_uninstall {
        emit_progress(
            app,
            90,
            "Registering with Windows Apps & Features",
            "Writing Uninstall metadata & obsidianrbx:// URL protocol...",
            "[REG] Registering HKCU Uninstall entry & obsidianrbx:// protocol",
        );
        let total_kb = ((exe_bytes.len() + EMBEDDED_ICON_ICO.len() + EMBEDDED_LOGO_PNG.len()) / 1024) as u32;
        register_uninstall_entry(
            &install_dir,
            &icon_path,
            &uninstaller_exe,
            total_kb,
        )?;
        let _ = register_url_protocol(&target_exe, &icon_path);
        registered_in_windows = true;
    }

    set_windows_startup(&target_exe, opts.start_with_windows)?;
    std::thread::sleep(Duration::from_millis(140));

    emit_progress(
        app,
        100,
        "Installation complete",
        "ObsidianRBX full installation is verified and ready to launch!",
        "[DONE] Full program installed with SHA-256 integrity confirmed.",
    );

    Ok(InstallSummary {
        install_dir: install_dir.to_string_lossy().to_string(),
        exe_path: target_exe.to_string_lossy().to_string(),
        installed_bytes: exe_bytes.len() as u64,
        sha256_verified: true,
        shortcuts_created,
        registered_in_windows,
    })
}

pub fn execute_uninstall(app: &AppHandle, wipe_vault: bool) -> Result<UninstallSummary> {
    let def = default_install_dir();
    let (existing_dir, _) = detect_existing_install(&def);
    let target_dir = existing_dir.map(PathBuf::from).unwrap_or(def);

    let mut removed = Vec::new();
    emit_progress(
        app,
        20,
        "Removing Windows shortcuts",
        "Cleaning Desktop and Start Menu program folder...",
        "[UNINSTALL] Removing .lnk shortcuts and Start Menu folder",
    );

    if let Some(desktop) = directories::UserDirs::new().and_then(|u| u.desktop_dir().map(PathBuf::from)) {
        let lnk = desktop.join("ObsidianRBX.lnk");
        if lnk.exists() && fs::remove_file(&lnk).is_ok() {
            removed.push("Desktop shortcut".to_string());
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let programs = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs");
        let menu_folder = programs.join("ObsidianRBX");
        if menu_folder.exists() && fs::remove_dir_all(&menu_folder).is_ok() {
            removed.push("Start Menu folder".to_string());
        }
        let legacy_lnk = programs.join("ObsidianRBX.lnk");
        if legacy_lnk.exists() && fs::remove_file(&legacy_lnk).is_ok() {
            removed.push("Start Menu shortcut".to_string());
        }
    }

    emit_progress(
        app,
        50,
        "Cleaning Windows Registry entries",
        "Removing Uninstall, URL protocol & Startup keys...",
        "[REG] Deleting HKCU Uninstall, obsidianrbx://, and Run entries",
    );
    let _ = unregister_uninstall_entry();
    let _ = unregister_url_protocol();
    let _ = set_windows_startup(Path::new(""), false);
    removed.push("Windows Apps & Features + URL protocol entries".to_string());

    emit_progress(
        app,
        75,
        "Removing application files",
        &format!("Cleaning {}", target_dir.display()),
        &format!("[DELETE] Removing program binaries & resources from {}", target_dir.display()),
    );
    close_running_obsidian();
    let app_exe = target_dir.join("ObsidianRBX.exe");
    if app_exe.exists() {
        fs::remove_file(&app_exe).context("Close ObsidianRBX before uninstalling")?;
        removed.push("ObsidianRBX.exe".to_string());
    }
    for file_name in ["app-manifest.json", "install.lock"] {
        let p = target_dir.join(file_name);
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
    }
    for dir_name in ["resources", "cache", "updates", "logs"] {
        let d = target_dir.join(dir_name);
        if d.exists() && fs::remove_dir_all(&d).is_ok() {
            removed.push(format!("{dir_name}\\"));
        }
    }

    if wipe_vault {
        for dir_name in ["vault", "config", "squads", "backups"] {
            let d = target_dir.join(dir_name);
            if d.exists() && fs::remove_dir_all(&d).is_ok() {
                removed.push(format!("{dir_name}\\"));
            }
        }
        if let Some(proj) = directories::ProjectDirs::from("com", "ObsidianRBX", "ObsidianRBX") {
            let data = proj.data_dir();
            if data.exists() && fs::remove_dir_all(data).is_ok() {
                removed.push(format!("Legacy vault data ({})", data.display()));
            }
        }
        // Full wipe: remove entire install folder after uninstall.exe exits
        schedule_dir_cleanup(&target_dir, true);
    } else {
        // Preserve user vault/, config/, squads/, backups/; delete only uninstall.exe after exit
        schedule_dir_cleanup(&target_dir, false);
    }

    emit_progress(
        app,
        100,
        "Uninstall complete",
        if wipe_vault {
            "ObsidianRBX and all local vault data were removed."
        } else {
            "ObsidianRBX removed. Your vault/, config/, squads/, and backups/ folders were safely preserved."
        },
        "[DONE] Clean uninstall finished.",
    );

    Ok(UninstallSummary {
        removed_dir: target_dir.to_string_lossy().to_string(),
        vault_wiped: wipe_vault,
        items_removed: removed,
    })
}

pub fn launch_installed_exe(exe_path: &str) -> Result<()> {
    Command::new(exe_path)
        .spawn()
        .with_context(|| format!("Failed to launch `{exe_path}`"))?;
    Ok(())
}

#[cfg(windows)]
fn close_running_obsidian() {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let _ = Command::new("taskkill.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/IM", "ObsidianRBX.exe", "/F"])
        .output();
    std::thread::sleep(Duration::from_millis(450));
}

#[cfg(not(windows))]
fn close_running_obsidian() {}

#[cfg(windows)]
fn schedule_dir_cleanup(dir: &Path, remove_entire_dir: bool) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let dir_str = dir.to_string_lossy().to_string();
    let script = if remove_entire_dir {
        format!("ping 127.0.0.1 -n 3 > NUL & rmdir /S /Q \"{}\"", dir_str)
    } else {
        let u1 = dir.join("uninstall.exe").to_string_lossy().to_string();
        let u2 = dir
            .join("Uninstall ObsidianRBX.exe")
            .to_string_lossy()
            .to_string();
        format!(
            "ping 127.0.0.1 -n 3 > NUL & del /F /Q \"{}\" \"{}\" 2>NUL",
            u1, u2
        )
    };
    let _ = Command::new("cmd.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/C", &script])
        .spawn();
}

#[cfg(not(windows))]
fn schedule_dir_cleanup(_dir: &Path, _remove_entire_dir: bool) {}

#[cfg(windows)]
fn create_windows_shortcut(
    target_exe: &Path,
    arguments: Option<&str>,
    working_dir: &Path,
    icon_path: &Path,
    shortcut_path: &Path,
    description: &str,
) -> Result<()> {
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

    let wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result = (|| -> Result<()> {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| anyhow!("CoCreateInstance(ShellLink) failed: {e}"))?;

            let target_w = wide(&target_exe.to_string_lossy());
            let dir_w = wide(&working_dir.to_string_lossy());
            let icon_w = wide(&icon_path.to_string_lossy());
            let desc_w = wide(description);

            link.SetPath(PCWSTR(target_w.as_ptr()))
                .map_err(|e| anyhow!("IShellLinkW::SetPath failed: {e}"))?;
            if let Some(args) = arguments {
                let args_w = wide(args);
                link.SetArguments(PCWSTR(args_w.as_ptr()))
                    .map_err(|e| anyhow!("IShellLinkW::SetArguments failed: {e}"))?;
            }
            link.SetWorkingDirectory(PCWSTR(dir_w.as_ptr()))
                .map_err(|e| anyhow!("IShellLinkW::SetWorkingDirectory failed: {e}"))?;
            link.SetDescription(PCWSTR(desc_w.as_ptr()))
                .map_err(|e| anyhow!("IShellLinkW::SetDescription failed: {e}"))?;
            link.SetIconLocation(PCWSTR(icon_w.as_ptr()), 0)
                .map_err(|e| anyhow!("IShellLinkW::SetIconLocation failed: {e}"))?;

            let persist: IPersistFile = link
                .cast()
                .map_err(|e| anyhow!("QueryInterface(IPersistFile) failed: {e}"))?;
            let lnk_w = wide(&shortcut_path.to_string_lossy());
            persist
                .Save(PCWSTR(lnk_w.as_ptr()), true)
                .map_err(|e| anyhow!("IPersistFile::Save failed: {e}"))?;
            Ok(())
        })();

        if init_hr.is_ok() {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(windows))]
fn create_windows_shortcut(
    _: &Path,
    _: Option<&str>,
    _: &Path,
    _: &Path,
    _: &Path,
    _: &str,
) -> Result<()> {
    Ok(())
}

#[cfg(windows)]
fn reg_set_sz(hkey: windows::Win32::System::Registry::HKEY, name: &str, value: &str) -> Result<()> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegSetValueExW, REG_SZ};
    let name_w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let val_w: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = unsafe {
        std::slice::from_raw_parts(val_w.as_ptr() as *const u8, val_w.len() * 2)
    };
    unsafe {
        RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), 0, REG_SZ, Some(bytes))
            .ok()
            .map_err(|e| anyhow!("RegSetValueExW({name}) failed: {e}"))?;
    }
    Ok(())
}

#[cfg(windows)]
fn reg_set_dword(hkey: windows::Win32::System::Registry::HKEY, name: &str, value: u32) -> Result<()> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegSetValueExW, REG_DWORD};
    let name_w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = value.to_le_bytes();
    unsafe {
        RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), 0, REG_DWORD, Some(&bytes))
            .ok()
            .map_err(|e| anyhow!("RegSetValueExW({name}) failed: {e}"))?;
    }
    Ok(())
}

#[cfg(windows)]
fn register_uninstall_entry(
    install_dir: &Path,
    icon_path: &Path,
    uninstaller_exe: &Path,
    size_kb: u32,
) -> Result<()> {
    use windows::core::w;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE,
    };

    unsafe {
        let mut hkey = HKEY::default();
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ObsidianRBX"),
            0,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
        .ok()
        .map_err(|e| anyhow!("Failed to create Uninstall registry key: {e}"))?;

        let res = (|| -> Result<()> {
            reg_set_sz(hkey, "DisplayName", APP_NAME)?;
            reg_set_sz(hkey, "DisplayVersion", APP_VERSION)?;
            reg_set_sz(hkey, "Publisher", PUBLISHER)?;
            reg_set_sz(hkey, "URLInfoAbout", REPO_URL)?;
            reg_set_sz(hkey, "InstallLocation", &install_dir.to_string_lossy())?;
            reg_set_sz(hkey, "DisplayIcon", &icon_path.to_string_lossy())?;
            reg_set_sz(
                hkey,
                "UninstallString",
                &format!("\"{}\" --uninstall", uninstaller_exe.display()),
            )?;
            reg_set_dword(hkey, "EstimatedSize", size_kb)?;
            reg_set_dword(hkey, "NoModify", 1)?;
            reg_set_dword(hkey, "NoRepair", 1)?;
            Ok(())
        })();
        let _ = RegCloseKey(hkey);
        res
    }
}

#[cfg(not(windows))]
fn register_uninstall_entry(_: &Path, _: &Path, _: &Path, _: u32) -> Result<()> {
    Ok(())
}

#[cfg(windows)]
fn register_url_protocol(target_exe: &Path, icon_path: &Path) -> Result<()> {
    use windows::core::w;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE,
    };

    unsafe {
        let mut root_key = HKEY::default();
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Classes\\obsidianrbx"),
            0,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut root_key,
            None,
        )
        .ok()
        .map_err(|e| anyhow!("Failed to create obsidianrbx protocol key: {e}"))?;
        let _ = reg_set_sz(root_key, "", "URL:ObsidianRBX Protocol");
        let _ = reg_set_sz(root_key, "URL Protocol", "");
        let _ = RegCloseKey(root_key);

        let mut icon_key = HKEY::default();
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Classes\\obsidianrbx\\DefaultIcon"),
            0,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut icon_key,
            None,
        )
        .is_ok()
        {
            let _ = reg_set_sz(icon_key, "", &icon_path.to_string_lossy());
            let _ = RegCloseKey(icon_key);
        }

        let mut cmd_key = HKEY::default();
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Classes\\obsidianrbx\\shell\\open\\command"),
            0,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut cmd_key,
            None,
        )
        .is_ok()
        {
            let _ = reg_set_sz(cmd_key, "", &format!("\"{}\" \"%1\"", target_exe.display()));
            let _ = RegCloseKey(cmd_key);
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn register_url_protocol(_: &Path, _: &Path) -> Result<()> {
    Ok(())
}

#[cfg(windows)]
fn unregister_url_protocol() -> Result<()> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegDeleteKeyW, HKEY_CURRENT_USER};
    unsafe {
        for key in [
            w!("Software\\Classes\\obsidianrbx\\shell\\open\\command"),
            w!("Software\\Classes\\obsidianrbx\\shell\\open"),
            w!("Software\\Classes\\obsidianrbx\\shell"),
            w!("Software\\Classes\\obsidianrbx\\DefaultIcon"),
            w!("Software\\Classes\\obsidianrbx"),
        ] {
            let _ = RegDeleteKeyW(HKEY_CURRENT_USER, key);
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn unregister_url_protocol() -> Result<()> {
    Ok(())
}

#[cfg(windows)]
fn unregister_uninstall_entry() -> Result<()> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegDeleteKeyW, HKEY_CURRENT_USER};
    unsafe {
        let _ = RegDeleteKeyW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ObsidianRBX"),
        );
    }
    Ok(())
}

#[cfg(not(windows))]
fn unregister_uninstall_entry() -> Result<()> {
    Ok(())
}

#[cfg(windows)]
fn set_windows_startup(target_exe: &Path, enable: bool) -> Result<()> {
    use windows::core::w;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_OPTION_NON_VOLATILE,
    };

    unsafe {
        let mut hkey = HKEY::default();
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            0,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
        .is_ok()
        {
            if enable {
                let _ = reg_set_sz(hkey, APP_NAME, &format!("\"{}\"", target_exe.display()));
            } else {
                let _ = RegDeleteValueW(hkey, w!("ObsidianRBX"));
            }
            let _ = RegCloseKey(hkey);
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn set_windows_startup(_: &Path, _: bool) -> Result<()> {
    Ok(())
}

#[cfg(windows)]
fn read_reg_string(
    root: windows::Win32::System::Registry::HKEY,
    subkey: &str,
    value_name: &str,
) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, KEY_READ};
    let sub_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let val_w: Vec<u16> = value_name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(root, PCWSTR(sub_w.as_ptr()), 0, KEY_READ, &mut hkey).is_err() {
            return None;
        }
        let mut buf = [0u16; 512];
        let mut cb = (buf.len() * 2) as u32;
        let res = RegQueryValueExW(
            hkey,
            if value_name.is_empty() {
                PCWSTR::null()
            } else {
                PCWSTR(val_w.as_ptr())
            },
            None,
            None,
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut cb),
        );
        let _ = RegCloseKey(hkey);
        if res.is_err() {
            return None;
        }
        let len = (cb as usize) / 2;
        let end = buf[..len.min(buf.len())]
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(len.min(buf.len()));
        Some(String::from_utf16_lossy(&buf[..end]))
    }
}

fn detect_existing_install(default_dir: &Path) -> (Option<String>, Option<String>) {
    #[cfg(windows)]
    {
        use windows::Win32::System::Registry::HKEY_CURRENT_USER;
        if let Some(loc) = read_reg_string(
            HKEY_CURRENT_USER,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ObsidianRBX",
            "InstallLocation",
        ) {
            let exe = PathBuf::from(&loc).join("ObsidianRBX.exe");
            if exe.exists() {
                let ver = read_reg_string(
                    HKEY_CURRENT_USER,
                    "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ObsidianRBX",
                    "DisplayVersion",
                );
                return (Some(loc), ver);
            }
        }
    }
    if default_dir.join("ObsidianRBX.exe").exists() {
        return (
            Some(default_dir.to_string_lossy().to_string()),
            Some("Installed".to_string()),
        );
    }
    (None, None)
}

fn detect_webview2_version() -> Option<String> {
    #[cfg(windows)]
    {
        use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        let key_wow = "SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        let key_std = "Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        read_reg_string(HKEY_LOCAL_MACHINE, key_wow, "pv")
            .or_else(|| read_reg_string(HKEY_CURRENT_USER, key_std, "pv"))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

fn detect_roblox_installed() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::System::Registry::HKEY_CLASSES_ROOT;
        if read_reg_string(HKEY_CLASSES_ROOT, "roblox\\DefaultIcon", "").is_some() {
            return true;
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        if PathBuf::from(local).join("Roblox").join("Versions").exists() {
            return true;
        }
    }
    false
}

fn detect_legacy_ram() -> bool {
    if let Some(desktop) = directories::UserDirs::new().and_then(|u| u.desktop_dir().map(PathBuf::from)) {
        if desktop.join("RAM").join("AccountData.json").exists()
            || desktop
                .join("Roblox Account Manager")
                .join("AccountData.json")
                .exists()
        {
            return true;
        }
    }
    false
}

#[cfg(windows)]
fn get_free_disk_mb(path: &Path) -> u64 {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let root = path
        .components()
        .next()
        .map(|c| format!("{}\\", c.as_os_str().to_string_lossy()))
        .unwrap_or_else(|| "C:\\".to_string());
    let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
    let mut free_avail = 0u64;
    unsafe {
        if GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free_avail), None, None).is_ok() {
            return free_avail / (1024 * 1024);
        }
    }
    0
}

#[cfg(not(windows))]
fn get_free_disk_mb(_: &Path) -> u64 {
    0
}
