use crate::commands::AppState;
use std::sync::Arc;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub fn setup_system_tray(app: &AppHandle, state: Arc<AppState>) -> tauri::Result<()> {
    let show_i = MenuItem::with_id(app, "tray_show", "Show ObsidianRBX", true, None::<&str>)?;
    let tile_i = MenuItem::with_id(
        app,
        "tray_tile",
        "Auto-Tile Roblox Windows",
        true,
        None::<&str>,
    )?;
    let save_pos_i = MenuItem::with_id(
        app,
        "tray_save_pos",
        "Save Window Positions",
        true,
        None::<&str>,
    )?;
    let toggle_wd_i = MenuItem::with_id(
        app,
        "tray_toggle_wd",
        "Toggle Auto-Rejoin Watchdog",
        true,
        None::<&str>,
    )?;
    let kill_all_i = MenuItem::with_id(
        app,
        "tray_kill_all",
        "Kill All Roblox Instances",
        true,
        None::<&str>,
    )?;
    let lock_i = MenuItem::with_id(
        app,
        "tray_lock",
        "Lock & Zeroize Vault",
        true,
        None::<&str>,
    )?;
    let quit_i = MenuItem::with_id(app, "tray_quit", "Quit ObsidianRBX", true, None::<&str>)?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_i,
            &sep1,
            &tile_i,
            &save_pos_i,
            &toggle_wd_i,
            &kill_all_i,
            &sep2,
            &lock_i,
            &quit_i,
        ],
    )?;

    let menu_state = Arc::clone(&state);
    let mut builder = TrayIconBuilder::with_id("obsidian-tray")
        .tooltip("ObsidianRBX - Multi-Instance Manager")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app, event| {
            let st = Arc::clone(&menu_state);
            match event.id.as_ref() {
                "tray_show" => show_main_window(app),
                "tray_tile" => {
                    tauri::async_runtime::spawn(async move {
                        let accounts = st.vault.lock().await.accounts_cloned().unwrap_or_default();
                        let _ = tokio::task::spawn_blocking(move || {
                            crate::win32::tile_roblox_windows(&accounts, None, 6)
                        })
                        .await;
                    });
                }
                "tray_save_pos" => {
                    tauri::async_runtime::spawn(async move {
                        let accounts = st.vault.lock().await.accounts_cloned().unwrap_or_default();
                        let instances = tokio::task::spawn_blocking(move || {
                            crate::win32::list_roblox_instances(&accounts)
                        })
                        .await
                        .unwrap_or_default();
                        let mut vault = st.vault.lock().await;
                        for inst in instances {
                            if let (Some(acc_id), Some(rect)) = (inst.account_id, inst.rect) {
                                let _ = vault.update_account_runtime(
                                    &acc_id,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    Some(rect),
                                );
                            }
                        }
                    });
                }
                "tray_toggle_wd" => {
                    let app_clone = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let mut vault = st.vault.lock().await;
                        let mut s = vault.settings();
                        s.watchdog.enabled = !s.watchdog.enabled;
                        let enabled = s.watchdog.enabled;
                        let _ = vault.save_settings(s);
                        drop(vault);
                        st.watchdog.lock().await.push_log(
                            "info",
                            "Tray",
                            if enabled {
                                "Watchdog resumed from System Tray"
                            } else {
                                "Watchdog paused from System Tray"
                            },
                        );
                        let _ = app_clone.emit("obsidian://settings-changed", enabled);
                    });
                }
                "tray_kill_all" => {
                    tauri::async_runtime::spawn(async move {
                        let accounts = st.vault.lock().await.accounts_cloned().unwrap_or_default();
                        let _ = tokio::task::spawn_blocking(move || {
                            for inst in crate::win32::list_roblox_instances(&accounts) {
                                let _ = crate::win32::kill_process(inst.pid);
                            }
                        })
                        .await;
                    });
                }
                "tray_lock" => {
                    let app_clone = app.clone();
                    tauri::async_runtime::spawn(async move {
                        st.vault.lock().await.lock();
                        let _ = app_clone.emit("obsidian://vault-locked", ());
                        show_main_window(&app_clone);
                    });
                }
                "tray_quit" => {
                    app.exit(0);
                }
                _ => {}
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// Register (or clear) the system-wide window tiling shortcut (default: `Ctrl+Shift+T`).
pub fn sync_global_tile_hotkey(
    app: &AppHandle,
    state: Arc<AppState>,
    enabled: bool,
    shortcut_str: &str,
) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    if !enabled || shortcut_str.trim().is_empty() {
        return Ok(());
    }

    gs.on_shortcut(shortcut_str, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let st = Arc::clone(&state);
            tauri::async_runtime::spawn(async move {
                let accounts = st.vault.lock().await.accounts_cloned().unwrap_or_default();
                let _ = tokio::task::spawn_blocking(move || {
                    crate::win32::tile_roblox_windows(&accounts, None, 6)
                })
                .await;
            });
        }
    })
    .map_err(|e| format!("Failed to register global hotkey `{shortcut_str}`: {e}"))?;

    Ok(())
}
