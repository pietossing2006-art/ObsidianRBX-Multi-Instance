pub mod commands;
pub mod crypto;
pub mod fastflags;
pub mod local_api;
pub mod login_webview;
pub mod models;
pub mod roblox_api;
pub mod tray;
pub mod updater;
pub mod vault;
pub mod watchdog;
pub mod win32;

use commands::AppState;
use std::sync::Arc;
use tauri::WindowEvent;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("obsidian_rbx=info")
        .init();

    let state = Arc::new(AppState::initialize().expect("Failed to initialize ObsidianRBX state"));

    // Clean up any partial update downloads and append startup marker to logs/obsidian.log
    {
        let vault = state.vault.blocking_lock();
        let layout = vault.layout().clone();
        updater::cleanup_previous_update_artifacts(&layout.updates_dir);
        let log_path = layout.logs_dir.join("obsidian.log");
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
        {
            use std::io::Write;
            let _ = writeln!(
                f,
                "[{}] [INFO] ObsidianRBX v{} started (mode={}, root={})",
                chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC"),
                updater::CURRENT_VERSION,
                if layout.is_installed_mode { "installed" } else { "workspace" },
                layout.root_dir.display()
            );
        }
    }

    let boot_state = Arc::clone(&state);
    let close_state = Arc::clone(&state);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(state)
        .on_window_event(move |window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let minimize = close_state
                        .vault
                        .try_lock()
                        .map(|v| v.settings().minimize_to_tray)
                        .unwrap_or(false);
                    if minimize {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let tray_state = Arc::clone(&boot_state);
            if let Err(e) = tray::setup_system_tray(&handle, Arc::clone(&tray_state)) {
                tracing::warn!("System tray setup warning: {e}");
            }

            // Read startup settings on the main thread so global hotkey registers cleanly on Windows
            let startup_settings = boot_state.vault.blocking_lock().settings();
            if let Err(e) = tray::sync_global_tile_hotkey(
                &handle,
                Arc::clone(&boot_state),
                startup_settings.enable_global_tile_hotkey,
                &startup_settings.tile_hotkey,
            ) {
                tracing::warn!("Global hotkey registration warning: {e}");
            }

            // Spawn Crash & Disconnect Auto-Rejoin Watchdog on Tauri's async runtime
            watchdog::spawn_watchdog_loop(Arc::clone(&boot_state));

            // Start Local REST API if enabled
            if startup_settings.local_api.enabled {
                let api_port = startup_settings.local_api.port;
                tauri::async_runtime::spawn(async move {
                    let mut api = boot_state.local_api.lock().await;
                    let _ = api.start(Arc::clone(&boot_state), api_port).await;
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Vault
            commands::get_vault_status,
            commands::init_vault,
            commands::unlock_vault,
            commands::lock_vault,
            commands::change_vault_encryption,
            // Accounts
            commands::list_accounts,
            commands::add_account_by_cookie,
            commands::bulk_add_cookies,
            commands::update_account_metadata,
            commands::remove_accounts,
            commands::reveal_account_cookie,
            commands::check_legacy_ram_locked,
            commands::import_legacy_ram_vault,
            // Native WebView2 Login & Account Browser
            commands::open_roblox_login,
            commands::capture_roblox_login,
            commands::close_roblox_login,
            commands::open_account_browser,
            // Presence & Health
            commands::refresh_accounts_health,
            commands::refresh_presence_and_avatars,
            // Launch
            commands::launch_accounts,
            // Server Browser & Games
            commands::search_games,
            commands::fetch_servers,
            commands::resolve_server_region,
            commands::list_favorites,
            commands::add_favorite,
            commands::remove_favorite,
            commands::list_recents,
            // Account Utilities
            commands::unlock_account_pin,
            commands::set_account_display_name,
            commands::set_account_follow_privacy,
            commands::send_friend_request_cmd,
            commands::block_user_cmd,
            commands::sign_out_other_sessions_cmd,
            commands::approve_quick_login_cmd,
            // Live Instances & Protection
            commands::list_running_instances,
            commands::focus_instance_window,
            commands::kill_instance_process,
            commands::kill_all_instances,
            commands::tile_instances,
            commands::save_instance_positions,
            commands::get_protection_status,
            // FastFlags
            commands::get_fast_flags_state,
            commands::save_and_apply_fast_flags,
            commands::reset_fast_flags,
            // Settings & Local API
            commands::get_settings,
            commands::update_settings,
            commands::get_local_api_status,
            commands::regenerate_local_api_token,
            commands::configure_local_api,
            // GitHub Auto-Updater
            commands::check_for_updates,
            commands::skip_update_version,
            commands::download_and_install_update,
            // Launch Squads
            commands::list_squads,
            commands::save_squad,
            commands::delete_squad,
            commands::launch_squad,
            // Crash & Disconnect Watchdog
            commands::get_watchdog_status,
            commands::set_watchdog_session_paused,
            commands::unwatch_session,
            commands::clear_watchdog_sessions,
            commands::force_rejoin_session,
            commands::quit_application,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ObsidianRBX");
}
