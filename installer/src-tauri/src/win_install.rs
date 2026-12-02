use anyhow::{anyhow, bail, Context, Result};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const APP_NAME: &str = "ObsidianRBX";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const PUBLISHER: &str = "ObsidianRBX";
pub const PAYLOAD_SHA256: &str = env!("OBSIDIAN_PAYLOAD_SHA256");
pub const PAYLOAD_RAW_SIZE: &str = env!("OBSIDIAN_PAYLOAD_RAW_SIZE");
pub const PAYLOAD_GZ_SIZE: &str = env!("OBSIDIAN_PAYLOAD_GZ_SIZE");
pub const EMBEDDED_PAYLOAD_GZ: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/obsidian-rbx.exe.gz"));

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
        "Preparing target workspace",
        &format!("Target: {}", install_dir.display()),
        &format!("[INIT] Creating directory {}", install_dir.display()),
    );
    fs::create_dir_all(&install_dir)
        .with_context(|| format!("Failed to create install folder `{}`", install_dir.display()))?;
    std::thread::sleep(Duration::from_millis(160));

    emit_progress(
        app,
        24,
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
        44,
        "Verifying SHA-256 integrity",
        &format!("Checking digest {}...", &PAYLOAD_SHA256[..16]),
        &format!("[CRYPTO] Verifying SHA-256 == {}", PAYLOAD_SHA256),
    );
    let actual_sha = hex::encode(Sha256::digest(&exe_bytes));
    if actual_sha != PAYLOAD_SHA256 {
        bail!("Payload SHA-256 verification failed! Expected {PAYLOAD_SHA256}, got {actual_sha}");
    }
    std::thread::sleep(Duration::from_millis(180));

    let target_exe = install_dir.join("ObsidianRBX.exe");
    emit_progress(
        app,
        62,
        "Installing ObsidianRBX.exe",
        &format!("Writing {:.2} MB native executable", exe_bytes.len() as f64 / 1_048_576.0),
        &format!("[WRITE] Deploying {}", target_exe.display()),
    );
    let tmp_exe = install_dir.join("ObsidianRBX.exe.tmp");
    fs::write(&tmp_exe, &exe_bytes).context("Failed to write temporary executable")?;
    if let Err(e) = fs::rename(&tmp_exe, &target_exe) {
        let _ = fs::remove_file(&tmp_exe);
        bail!("Cannot overwrite ObsidianRBX.exe (close running ObsidianRBX first): {e}");
    }

    // Deploy self as dedicated Uninstaller inside install directory
    let uninstaller_exe = install_dir.join("Uninstall ObsidianRBX.exe");
    if let Ok(current_exe) = std::env::current_exe() {
        if current_exe != uninstaller_exe {
            let _ = fs::copy(&current_exe, &uninstaller_exe);
        }
    }
    std::thread::sleep(Duration::from_millis(160));

    // Create native Windows COM `.lnk` shortcuts
    let mut shortcuts_created = Vec::new();
    emit_progress(
        app,
        78,
        "Creating Windows Shell shortcuts",
        "Binding native IShellLinkW icons and metadata...",
        "[SHELL] Writing Windows shortcuts via COM IShellLinkW",
    );

    if opts.create_desktop_shortcut {
        if let Some(desktop) = directories::UserDirs::new().and_then(|u| u.desktop_dir().map(PathBuf::from)) {
            let lnk = desktop.join("ObsidianRBX.lnk");
            create_windows_shortcut(
                &target_exe,
                &install_dir,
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
            let _ = fs::create_dir_all(&programs);
            let lnk = programs.join("ObsidianRBX.lnk");
            create_windows_shortcut(
                &target_exe,
                &install_dir,
                &lnk,
                "ObsidianRBX — Modern Roblox Account & Multi-Instance Manager",
            )?;
            shortcuts_created.push(format!("Start Menu ({})", lnk.display()));
        }
    }
    std::thread::sleep(Duration::from_millis(150));

    // Registry Apps & Features + Optional Startup
    let mut registered_in_windows = false;
    if opts.register_uninstall {
        emit_progress(
            app,
            90,
            "Registering with Windows Apps & Features",
            "Writing HKCU Uninstall metadata...",
            "[REG] Registering HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ObsidianRBX",
        );
        register_uninstall_entry(
            &install_dir,
            &target_exe,
            &uninstaller_exe,
            (exe_bytes.len() / 1024) as u32,
        )?;
        registered_in_windows = true;
    }

    set_windows_startup(&target_exe, opts.start_with_windows)?;
    std::thread::sleep(Duration::from_millis(160));

    emit_progress(
        app,
        100,
        "Installation complete",
        "ObsidianRBX is verified and ready to launch!",
        "[DONE] Installation succeeded with SHA-256 integrity confirmed.",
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
        "Cleaning Desktop and Start Menu links...",
        "[UNINSTALL] Removing .lnk shortcuts",
    );

    if let Some(desktop) = directories::UserDirs::new().and_then(|u| u.desktop_dir().map(PathBuf::from)) {
        let lnk = desktop.join("ObsidianRBX.lnk");
        if lnk.exists() && fs::remove_file(&lnk).is_ok() {
            removed.push("Desktop shortcut".to_string());
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let lnk = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("ObsidianRBX.lnk");
        if lnk.exists() && fs::remove_file(&lnk).is_ok() {
            removed.push("Start Menu shortcut".to_string());
        }
    }

    emit_progress(
        app,
        50,
        "Cleaning Windows Registry entries",
        "Removing Uninstall and Startup keys...",
        "[REG] Deleting HKCU Uninstall and Run entries",
    );
    let _ = unregister_uninstall_entry();
    let _ = set_windows_startup(Path::new(""), false);
    removed.push("Windows Apps & Features entry".to_string());

    emit_progress(
        app,
        75,
        "Removing application binaries",
        &format!("Cleaning {}", target_dir.display()),
        &format!("[DELETE] Removing ObsidianRBX.exe from {}", target_dir.display()),
    );
    let app_exe = target_dir.join("ObsidianRBX.exe");
    if app_exe.exists() {
        fs::remove_file(&app_exe).context("Close ObsidianRBX before uninstalling")?;
        removed.push("ObsidianRBX.exe".to_string());
    }

    if wipe_vault {
        if let Some(proj) = directories::ProjectDirs::from("com", "ObsidianRBX", "ObsidianRBX") {
            let data = proj.data_dir();
            if data.exists() && fs::remove_dir_all(data).is_ok() {
                removed.push(format!("Encrypted vault & settings ({})", data.display()));
            }
        }
    }

    // Schedule clean removal of install folder (handles running from Uninstall ObsidianRBX.exe)
    schedule_dir_cleanup(&target_dir);

    emit_progress(
        app,
        100,
        "Uninstall complete",
        if wipe_vault {
            "ObsidianRBX and all local vault data were removed."
        } else {
            "ObsidianRBX removed. Your encrypted vault was safely preserved."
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
fn schedule_dir_cleanup(dir: &Path) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let dir_str = dir.to_string_lossy().to_string();
    let _ = Command::new("cmd.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "/C",
            &format!("ping 127.0.0.1 -n 3 > NUL & rmdir /S /Q \"{}\"", dir_str),
        ])
        .spawn();
}

#[cfg(not(windows))]
fn schedule_dir_cleanup(_dir: &Path) {}

#[cfg(windows)]
fn create_windows_shortcut(
    target_exe: &Path,
    working_dir: &Path,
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
            let desc_w = wide(description);

            link.SetPath(PCWSTR(target_w.as_ptr()))
                .map_err(|e| anyhow!("IShellLinkW::SetPath failed: {e}"))?;
            link.SetWorkingDirectory(PCWSTR(dir_w.as_ptr()))
                .map_err(|e| anyhow!("IShellLinkW::SetWorkingDirectory failed: {e}"))?;
            link.SetDescription(PCWSTR(desc_w.as_ptr()))
                .map_err(|e| anyhow!("IShellLinkW::SetDescription failed: {e}"))?;
            link.SetIconLocation(PCWSTR(target_w.as_ptr()), 0)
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
fn create_windows_shortcut(_: &Path, _: &Path, _: &Path, _: &str) -> Result<()> {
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
    target_exe: &Path,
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
            reg_set_sz(hkey, "InstallLocation", &install_dir.to_string_lossy())?;
            reg_set_sz(hkey, "DisplayIcon", &format!("{},0", target_exe.display()))?;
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
