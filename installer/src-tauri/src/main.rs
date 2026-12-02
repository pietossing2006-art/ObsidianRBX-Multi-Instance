#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod win_install;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, State};
use win_install::{InstallOptions, InstallSummary, PreflightInfo, UninstallSummary};

struct SetupFlags {
    uninstall_mode: AtomicBool,
}

#[tauri::command]
fn get_preflight(flags: State<'_, SetupFlags>) -> PreflightInfo {
    win_install::get_preflight_info(flags.uninstall_mode.load(Ordering::Relaxed))
}

#[tauri::command]
async fn start_install(app: AppHandle, options: InstallOptions) -> Result<InstallSummary, String> {
    tauri::async_runtime::spawn_blocking(move || win_install::execute_install(&app, options))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn start_uninstall(app: AppHandle, wipe_vault: bool) -> Result<UninstallSummary, String> {
    tauri::async_runtime::spawn_blocking(move || win_install::execute_uninstall(&app, wipe_vault))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn launch_and_exit(app: AppHandle, exe_path: String) -> Result<(), String> {
    win_install::launch_installed_exe(&exe_path).map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

fn main() {
    let uninstall_flag = std::env::args().any(|a| {
        a.eq_ignore_ascii_case("--uninstall") || a.eq_ignore_ascii_case("/uninstall")
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SetupFlags {
            uninstall_mode: AtomicBool::new(uninstall_flag),
        })
        .invoke_handler(tauri::generate_handler![
            get_preflight,
            start_install,
            start_uninstall,
            launch_and_exit
        ])
        .run(tauri::generate_context!())
        .expect("error running ObsidianRBX Setup");
}
