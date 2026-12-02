pub mod commands;
pub mod crypto;
pub mod fastflags;
pub mod local_api;
pub mod login_webview;
pub mod models;
pub mod roblox_api;
pub mod updater;
pub mod vault;
pub mod win32;

use commands::AppState;
use std::sync::Arc;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("obsidian_rbx=info")
        .init();

    // Clean up any `.old` executable left over from a previous portable self-update
    updater::cleanup_previous_update_artifacts();

    let state = Arc::new(AppState::initialize().expect("Failed to initialize ObsidianRBX state"));

    // Auto-start Local REST API if enabled in settings
    let boot_state = Arc::clone(&state);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .setup(move |_app| {
            tauri::async_runtime::spawn(async move {
                let cfg = boot_state.vault.lock().await.settings().local_api;
                if cfg.enabled {
                    let mut api = boot_state.local_api.lock().await;
                    let _ = api.start(Arc::clone(&boot_state), cfg.port).await;
                }
            });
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
            // Native WebView2 Login
            commands::open_roblox_login,
            commands::capture_roblox_login,
            commands::close_roblox_login,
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
            // Auto-Updater
            commands::check_for_updates,
            commands::download_and_install_update,
            commands::apply_local_update_package,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ObsidianRBX");
}
