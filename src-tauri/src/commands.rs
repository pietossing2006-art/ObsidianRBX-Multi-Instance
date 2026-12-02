use crate::crypto::{generate_api_token, sha256_hex};
use crate::fastflags;
use crate::local_api::LocalApiHandle;
use crate::login_webview;
use crate::models::{
    Account, AccountView, AppSettings, DiagnosticsExportResult, FastFlagsState, FavoriteGame,
    GameSearchItem, ImportResult, IntegrityReport, LaunchOutcome, LaunchRequest, LaunchSquad,
    LocalApiConfig, LocalApiStatus, LogFileContent, RecentGame, RunningInstance,
    ServerPageResponse, SystemProtectionStatus, SystemTelemetrySnapshot, ThemeDescriptor,
    UpdateCheckResult, VaultMode, VaultStatus, WatchdogStatusSnapshot,
};
use crate::roblox_api::RobloxClient;
use crate::system_suite;
use crate::tray;
use crate::updater;
use crate::vault::{generate_browser_tracker_id, VaultManager};
use crate::watchdog::WatchdogManager;
use crate::win32::ProtectionManager;
use chrono::Utc;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tokio::sync::Mutex;
use uuid::Uuid;

pub struct AppState {
    pub vault: Mutex<VaultManager>,
    pub roblox: RobloxClient,
    pub protection: Mutex<ProtectionManager>,
    pub local_api: Mutex<LocalApiHandle>,
    pub watchdog: Mutex<WatchdogManager>,
}

impl AppState {
    pub fn initialize() -> anyhow::Result<Self> {
        let vault = VaultManager::new()?;
        let settings = vault.settings();
        let logs_dir = vault.logs_dir().to_path_buf();
        let roblox = RobloxClient::new()?;
        let mut protection = ProtectionManager::new();
        protection.set_multi_roblox(settings.multi_roblox);
        protection.set_cookie_lock_773(settings.cookie_lock_773);

        Ok(Self {
            vault: Mutex::new(vault),
            roblox,
            protection: Mutex::new(protection),
            local_api: Mutex::new(LocalApiHandle::new()),
            watchdog: Mutex::new(WatchdogManager::with_log_dir(&logs_dir)),
        })
    }
}

fn err_str(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------- Vault Lifecycle ----------

#[tauri::command]
pub async fn get_vault_status(state: State<'_, Arc<AppState>>) -> Result<VaultStatus, String> {
    Ok(state.vault.lock().await.status())
}

#[tauri::command]
pub async fn init_vault(
    state: State<'_, Arc<AppState>>,
    mode: VaultMode,
    password: Option<String>,
) -> Result<VaultStatus, String> {
    state
        .vault
        .lock()
        .await
        .init_vault(mode, password)
        .map_err(err_str)
}

#[tauri::command]
pub async fn unlock_vault(
    state: State<'_, Arc<AppState>>,
    password: Option<String>,
) -> Result<VaultStatus, String> {
    state
        .vault
        .lock()
        .await
        .unlock(password)
        .map_err(err_str)
}

#[tauri::command]
pub async fn lock_vault(state: State<'_, Arc<AppState>>) -> Result<VaultStatus, String> {
    Ok(state.vault.lock().await.lock())
}

#[tauri::command]
pub async fn change_vault_encryption(
    state: State<'_, Arc<AppState>>,
    mode: VaultMode,
    password: Option<String>,
) -> Result<VaultStatus, String> {
    state
        .vault
        .lock()
        .await
        .change_encryption(mode, password)
        .map_err(err_str)
}

// ---------- Accounts CRUD & Import ----------

#[tauri::command]
pub async fn list_accounts(state: State<'_, Arc<AppState>>) -> Result<Vec<AccountView>, String> {
    state.vault.lock().await.account_views().map_err(err_str)
}

#[tauri::command]
pub async fn add_account_by_cookie(
    state: State<'_, Arc<AppState>>,
    cookie: String,
    group: Option<String>,
    alias: Option<String>,
) -> Result<AccountView, String> {
    let clean_cookie = cookie.trim().trim_start_matches(".ROBLOSECURITY=").to_string();
    if clean_cookie.is_empty() {
        return Err("Cookie cannot be empty".into());
    }
    let profile = state
        .roblox
        .validate_cookie(&clean_cookie)
        .await
        .map_err(err_str)?;

    let account = Account {
        id: Uuid::new_v4().to_string(),
        user_id: profile.user_id,
        username: profile.username,
        display_name: Some(profile.display_name),
        alias: alias.unwrap_or_default(),
        description: String::new(),
        group: group
            .filter(|g| !g.trim().is_empty())
            .unwrap_or_else(|| "Default".to_string()),
        tags: Vec::new(),
        security_token: clean_cookie,
        browser_tracker_id: generate_browser_tracker_id(),
        valid: true,
        robux: profile.robux,
        avatar_url: profile.avatar_url,
        region: None,
        last_use: Some(Utc::now().to_rfc3339()),
        created_at: Utc::now().to_rfc3339(),
        fields: BTreeMap::new(),
        max_fps: None,
        window_rect: None,
        presence: None,
    };

    state
        .vault
        .lock()
        .await
        .upsert_account(account)
        .map_err(err_str)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkImportReport {
    pub added: usize,
    pub failed: usize,
    pub errors: Vec<String>,
}

#[tauri::command]
pub async fn bulk_add_cookies(
    state: State<'_, Arc<AppState>>,
    cookies_text: String,
    group: Option<String>,
) -> Result<BulkImportReport, String> {
    let lines: Vec<String> = cookies_text
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();

    let mut added = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();
    let grp = group
        .filter(|g| !g.trim().is_empty())
        .unwrap_or_else(|| "Default".to_string());

    for (idx, line) in lines.iter().enumerate() {
        // Support raw cookie OR `user:pass:cookie` combo lines where cookie starts with `_|WARNING:`
        let token = if let Some(pos) = line.find("_|WARNING:") {
            &line[pos..]
        } else {
            line.trim_start_matches(".ROBLOSECURITY=")
        };
        match state.roblox.validate_cookie(token).await {
            Ok(profile) => {
                let acc = Account {
                    id: Uuid::new_v4().to_string(),
                    user_id: profile.user_id,
                    username: profile.username,
                    display_name: Some(profile.display_name),
                    alias: String::new(),
                    description: String::new(),
                    group: grp.clone(),
                    tags: Vec::new(),
                    security_token: token.to_string(),
                    browser_tracker_id: generate_browser_tracker_id(),
                    valid: true,
                    robux: profile.robux,
                    avatar_url: profile.avatar_url,
                    region: None,
                    last_use: Some(Utc::now().to_rfc3339()),
                    created_at: Utc::now().to_rfc3339(),
                    fields: BTreeMap::new(),
                    max_fps: None,
                    window_rect: None,
                    presence: None,
                };
                if state.vault.lock().await.upsert_account(acc).is_ok() {
                    added += 1;
                } else {
                    failed += 1;
                }
            }
            Err(e) => {
                failed += 1;
                errors.push(format!("Line {}: {e}", idx + 1));
            }
        }
    }

    Ok(BulkImportReport {
        added,
        failed,
        errors,
    })
}

#[tauri::command]
pub async fn update_account_metadata(
    state: State<'_, Arc<AppState>>,
    id: String,
    alias: Option<String>,
    description: Option<String>,
    group: Option<String>,
    tags: Option<Vec<String>>,
    max_fps: Option<Option<u32>>,
    fields: Option<BTreeMap<String, String>>,
) -> Result<AccountView, String> {
    state
        .vault
        .lock()
        .await
        .update_account_metadata(&id, alias, description, group, tags, max_fps, fields)
        .map_err(err_str)
}

#[tauri::command]
pub async fn remove_accounts(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
) -> Result<usize, String> {
    state
        .vault
        .lock()
        .await
        .remove_accounts(&ids)
        .map_err(err_str)
}

#[tauri::command]
pub async fn reveal_account_cookie(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<String, String> {
    let acc = state.vault.lock().await.get_account(&id).map_err(err_str)?;
    Ok(acc.security_token)
}

#[tauri::command]
pub async fn check_legacy_ram_locked(path: String) -> Result<bool, String> {
    let bytes = std::fs::read(&path).map_err(err_str)?;
    Ok(crate::crypto::is_legacy_ram_password_locked(&bytes))
}

#[tauri::command]
pub async fn import_legacy_ram_vault(
    state: State<'_, Arc<AppState>>,
    path: String,
    password: Option<String>,
) -> Result<ImportResult, String> {
    state
        .vault
        .lock()
        .await
        .import_legacy_ram(&path, password.as_deref())
        .map_err(err_str)
}

// ---------- Native Interactive Login WebView2 ----------

#[tauri::command]
pub async fn open_roblox_login(app: AppHandle) -> Result<(), String> {
    login_webview::open_roblox_login_window(&app).map_err(err_str)
}

#[tauri::command]
pub async fn capture_roblox_login(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    group: Option<String>,
) -> Result<Option<AccountView>, String> {
    match login_webview::capture_login_cookie(&app, true) {
        Ok(cookie) => {
            let view = add_account_by_cookie(state, cookie, group, None).await?;
            Ok(Some(view))
        }
        Err(e) if e.to_string().contains("NOT_SIGNED_IN_YET") => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn close_roblox_login(app: AppHandle) -> Result<(), String> {
    login_webview::close_login_window(&app);
    Ok(())
}

#[tauri::command]
pub async fn open_account_browser(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    account_id: String,
    target_url: Option<String>,
) -> Result<(), String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    let url = target_url
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| "https://www.roblox.com/home".to_string());
    login_webview::open_signed_in_account_browser(
        &app,
        &acc.id,
        &acc.username,
        &acc.security_token,
        &url,
    )
    .map_err(err_str)
}

// ---------- Live Refresh (Health, Robux, Avatars, Presence) ----------

#[tauri::command]
pub async fn refresh_accounts_health(
    state: State<'_, Arc<AppState>>,
    account_ids: Option<Vec<String>>,
) -> Result<Vec<AccountView>, String> {
    let accounts = state.vault.lock().await.accounts_cloned().map_err(err_str)?;
    let targets: Vec<Account> = match account_ids {
        Some(ids) if !ids.is_empty() => accounts
            .into_iter()
            .filter(|a| ids.contains(&a.id))
            .collect(),
        _ => accounts,
    };

    // Concurrent profile + Robux check (bounded to 6 parallel requests)
    let semaphore = Arc::new(tokio::sync::Semaphore::new(6));
    let mut handles = Vec::new();
    for acc in targets {
        let client = state.roblox.clone();
        let sem = semaphore.clone();
        handles.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await.ok()?;
            let res = client.validate_cookie(&acc.security_token).await;
            Some((acc.id, res))
        }));
    }

    for h in handles {
        if let Ok(Some((id, res))) = h.await {
            let mut vault = state.vault.lock().await;
            match res {
                Ok(prof) => {
                    let _ = vault.update_account_runtime(
                        &id,
                        Some(true),
                        prof.robux,
                        prof.avatar_url,
                        Some(prof.display_name),
                        None,
                        None,
                        None,
                        None,
                    );
                }
                Err(_) => {
                    let _ = vault.update_account_runtime(
                        &id,
                        Some(false),
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                    );
                }
            }
        }
    }

    refresh_presence_and_avatars(state).await
}

#[tauri::command]
pub async fn refresh_presence_and_avatars(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<AccountView>, String> {
    let (accounts, valid_cookie) = {
        let vault = state.vault.lock().await;
        let accs = vault.accounts_cloned().map_err(err_str)?;
        let cookie = vault.get_any_valid_account().map(|a| a.security_token);
        (accs, cookie)
    };

    let user_ids: Vec<i64> = accounts
        .iter()
        .map(|a| a.user_id)
        .filter(|&id| id > 0)
        .collect();
    let missing_avatar_ids: Vec<i64> = accounts
        .iter()
        .filter(|a| a.user_id > 0 && a.avatar_url.is_none())
        .map(|a| a.user_id)
        .collect();

    let (presences, avatars) = tokio::join!(
        state
            .roblox
            .get_presence_batch(valid_cookie.as_deref(), &user_ids),
        state.roblox.get_avatar_headshots(&missing_avatar_ids)
    );

    let mut vault = state.vault.lock().await;
    if let Ok(plist) = presences {
        for p in plist {
            if let Some(acc) = accounts.iter().find(|a| a.user_id == p.user_id) {
                let _ = vault.update_account_runtime(
                    &acc.id,
                    None,
                    None,
                    None,
                    None,
                    None,
                    Some(p),
                    None,
                    None,
                );
            }
        }
    }
    if let Ok(amap) = avatars {
        for (uid, url) in amap {
            if let Some(acc) = accounts.iter().find(|a| a.user_id == uid) {
                let _ = vault.update_account_runtime(
                    &acc.id,
                    None,
                    None,
                    Some(url),
                    None,
                    None,
                    None,
                    None,
                    None,
                );
            }
        }
    }

    vault.account_views().map_err(err_str)
}

// ---------- Launching & Multi-Instance ----------

pub async fn execute_launch(
    state: &Arc<AppState>,
    req: LaunchRequest,
) -> Result<Vec<LaunchOutcome>, String> {
    execute_launch_internal(state, req, false).await
}

pub async fn execute_launch_internal(
    state: &Arc<AppState>,
    req: LaunchRequest,
    is_watchdog_relaunch: bool,
) -> Result<Vec<LaunchOutcome>, String> {
    let settings = state.vault.lock().await.settings();

    // Ensure Multi-Roblox mutex & 773 cookie lock are applied if enabled
    {
        let mut prot = state.protection.lock().await;
        prot.set_multi_roblox(settings.multi_roblox);
        prot.set_cookie_lock_773(settings.cookie_lock_773);
    }

    let mut accounts = Vec::new();
    {
        let vault = state.vault.lock().await;
        for id in &req.account_ids {
            accounts.push(vault.get_account(id).map_err(err_str)?);
        }
    }
    if accounts.is_empty() {
        return Err("Select at least one account to launch".into());
    }

    // Resolve optional Follow User target once
    let follow_uid = if let Some(user) = req
        .follow_username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(num) = user.parse::<i64>() {
            Some(num)
        } else {
            let (uid, _) = state
                .roblox
                .resolve_username_to_id(user)
                .await
                .map_err(err_str)?;
            Some(uid)
        }
    } else {
        None
    };

    // Optional shuffle JobID resolution
    let mut resolved_job_id = req.job_id.clone().filter(|s| !s.trim().is_empty());
    if follow_uid.is_none()
        && req.vip_link.as_deref().map(str::trim).unwrap_or("").is_empty()
        && resolved_job_id.is_none()
        && req.shuffle_server
    {
        if let Some(pid) = req.place_id {
            if let Ok(jid) = state
                .roblox
                .pick_shuffle_job_id(
                    Some(&accounts[0].security_token),
                    pid,
                    req.shuffle_lowest,
                    settings.shuffle_page_count,
                )
                .await
            {
                resolved_job_id = Some(jid);
            }
        }
    }

    let mut outcomes = Vec::new();
    let mut launched_place_id: Option<i64> = req.place_id;

    for (idx, acc) in accounts.iter().enumerate() {
        if idx > 0 && settings.launch_delay_ms > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(settings.launch_delay_ms)).await;
        }

        // Apply FastFlags / per-account FPS override if configured
        if settings.unlock_fps
            || acc.max_fps.is_some()
            || settings.custom_fast_flags.trim().len() > 2
        {
            let _ = fastflags::apply_fast_flags(&settings, Some(acc));
        }

        // Close previous Roblox process for this account if configured
        if settings.auto_close_last_process && !acc.browser_tracker_id.is_empty() {
            let tid = acc.browser_tracker_id.clone();
            let _ = tokio::task::spawn_blocking(move || crate::win32::close_instances_by_tracker(&tid))
                .await;
        }

        let ticket_res = state.roblox.get_auth_ticket(&acc.security_token).await;
        let (ticket, csrf) = match ticket_res {
            Ok(pair) => pair,
            Err(e) => {
                let _ = state.vault.lock().await.update_account_runtime(
                    &acc.id,
                    Some(false),
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                );
                outcomes.push(LaunchOutcome {
                    account_id: acc.id.clone(),
                    username: acc.username.clone(),
                    success: false,
                    message: e.to_string(),
                });
                continue;
            }
        };

        let mut target_place = req.place_id.unwrap_or(0);
        let mut target_job = resolved_job_id.clone();
        let mut vip_pair: Option<(String, String)> = None;

        if let Some(vip_url) = req
            .vip_link
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            match state
                .roblox
                .resolve_vip_or_share_link(&acc.security_token, &csrf, vip_url, req.place_id)
                .await
            {
                Ok(resolved) => {
                    target_place = resolved.place_id;
                    launched_place_id = Some(target_place);
                    if resolved.is_vip {
                        if let (Some(ac), Some(lc)) = (resolved.access_code, resolved.link_code) {
                            vip_pair = Some((ac, lc));
                        }
                    } else if resolved.job_id.is_some() {
                        target_job = resolved.job_id;
                    }
                }
                Err(e) => {
                    outcomes.push(LaunchOutcome {
                        account_id: acc.id.clone(),
                        username: acc.username.clone(),
                        success: false,
                        message: e.to_string(),
                    });
                    continue;
                }
            }
        }

        if follow_uid.is_none() && target_place <= 0 {
            outcomes.push(LaunchOutcome {
                account_id: acc.id.clone(),
                username: acc.username.clone(),
                success: false,
                message: "Provide a Place ID, VIP Server link, or Follow Username".into(),
            });
            continue;
        }

        let uri = RobloxClient::build_launch_uri(
            &ticket,
            &acc.browser_tracker_id,
            target_place,
            target_job.as_deref(),
            vip_pair
                .as_ref()
                .map(|(a, l)| (a.as_str(), l.as_str())),
            follow_uid,
        );

        let launch_res = tokio::task::spawn_blocking(move || crate::win32::launch_roblox_uri(&uri))
            .await
            .map_err(|e| anyhow::anyhow!("{e}"))
            .and_then(|r| r);

        match launch_res {
            Ok(()) => {
                let _ = state.vault.lock().await.update_account_runtime(
                    &acc.id,
                    Some(true),
                    None,
                    None,
                    None,
                    Some(Utc::now().to_rfc3339()),
                    None,
                    None,
                    None,
                );
                // Restore saved window position asynchronously if configured
                if settings.remember_window_positions {
                    if let Some(rect) = acc.window_rect.clone() {
                        let tracker = acc.browser_tracker_id.clone();
                        let acc_clone = acc.clone();
                        tokio::spawn(async move {
                            for _ in 0..40 {
                                tokio::time::sleep(std::time::Duration::from_millis(600)).await;
                                let list = tokio::task::spawn_blocking({
                                    let a = vec![acc_clone.clone()];
                                    move || crate::win32::list_roblox_instances(&a)
                                })
                                .await
                                .unwrap_or_default();
                                if let Some(inst) = list
                                    .into_iter()
                                    .find(|i| i.tracker_id.as_deref() == Some(tracker.as_str()) && i.hwnd != 0)
                                {
                                    let _ = crate::win32::move_window(inst.hwnd, &rect);
                                    break;
                                }
                            }
                        });
                    }
                }
                // Enroll into Crash & Disconnect Watchdog if enabled
                if settings.watchdog.enabled || is_watchdog_relaunch {
                    let effective_req = LaunchRequest {
                        account_ids: vec![acc.id.clone()],
                        place_id: if target_place > 0 { Some(target_place) } else { req.place_id },
                        job_id: target_job.clone(),
                        vip_link: req.vip_link.clone(),
                        follow_username: req.follow_username.clone(),
                        shuffle_server: req.shuffle_server,
                        shuffle_lowest: req.shuffle_lowest,
                    };
                    state.watchdog.lock().await.register_launch(
                        acc.id.clone(),
                        acc.username.clone(),
                        acc.user_id,
                        acc.browser_tracker_id.clone(),
                        &effective_req,
                        is_watchdog_relaunch,
                    );
                }
                outcomes.push(LaunchOutcome {
                    account_id: acc.id.clone(),
                    username: acc.username.clone(),
                    success: true,
                    message: if follow_uid.is_some() {
                        "Launched (Following user)".into()
                    } else if vip_pair.is_some() {
                        format!("Launched into VIP server (Place {target_place})")
                    } else {
                        format!("Launched into Place {target_place}")
                    },
                });
            }
            Err(e) => {
                outcomes.push(LaunchOutcome {
                    account_id: acc.id.clone(),
                    username: acc.username.clone(),
                    success: false,
                    message: e.to_string(),
                });
            }
        }
    }

    if settings.enable_sound_effects && outcomes.iter().any(|o| o.success) {
        let layout = state.vault.lock().await.layout().clone();
        system_suite::play_sound_cue(
            &layout,
            if is_watchdog_relaunch { "rejoin" } else { "launch" },
        );
    }

    // Record recent game
    if let Some(pid) = launched_place_id.filter(|&p| p > 0) {
        if let Ok((name, _, icon)) = state
            .roblox
            .get_game_details(Some(&accounts[0].security_token), pid)
            .await
        {
            let _ = state.vault.lock().await.record_recent(RecentGame {
                place_id: pid,
                name,
                icon_url: icon,
                last_played: Utc::now().to_rfc3339(),
            });
        }
    }

    Ok(outcomes)
}

#[tauri::command]
pub async fn launch_accounts(
    state: State<'_, Arc<AppState>>,
    request: LaunchRequest,
) -> Result<Vec<LaunchOutcome>, String> {
    execute_launch(&state, request).await
}

// ---------- Server Browser & Favorites ----------

#[tauri::command]
pub async fn search_games(
    state: State<'_, Arc<AppState>>,
    query: String,
) -> Result<Vec<GameSearchItem>, String> {
    let cookie = state
        .vault
        .lock()
        .await
        .get_any_valid_account()
        .map(|a| a.security_token);
    state
        .roblox
        .search_games(cookie.as_deref(), &query)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn fetch_servers(
    state: State<'_, Arc<AppState>>,
    place_id: i64,
    sort_asc: bool,
    cursor: Option<String>,
    exclude_full: bool,
    private_servers: bool,
) -> Result<ServerPageResponse, String> {
    let cookie = state
        .vault
        .lock()
        .await
        .get_any_valid_account()
        .map(|a| a.security_token);
    state
        .roblox
        .get_servers(
            cookie.as_deref(),
            place_id,
            sort_asc,
            cursor.as_deref(),
            exclude_full,
            private_servers,
        )
        .await
        .map_err(err_str)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerRegionResult {
    pub job_id: String,
    pub ip: Option<String>,
    pub region: String,
    pub ping_ms: Option<u32>,
}

#[tauri::command]
pub async fn resolve_server_region(
    state: State<'_, Arc<AppState>>,
    place_id: i64,
    job_id: String,
) -> Result<ServerRegionResult, String> {
    let cookie = state
        .vault
        .lock()
        .await
        .get_any_valid_account()
        .map(|a| a.security_token)
        .ok_or_else(|| "Add at least one valid account to resolve server regions".to_string())?;
    let (ip, region, ping_ms) = state
        .roblox
        .resolve_server_region(&cookie, place_id, &job_id)
        .await
        .map_err(err_str)?;
    Ok(ServerRegionResult {
        job_id,
        ip,
        region,
        ping_ms,
    })
}

#[tauri::command]
pub async fn list_favorites(state: State<'_, Arc<AppState>>) -> Result<Vec<FavoriteGame>, String> {
    Ok(state.vault.lock().await.favorites())
}

#[tauri::command]
pub async fn add_favorite(
    state: State<'_, Arc<AppState>>,
    place_id: i64,
    private_server: Option<String>,
) -> Result<Vec<FavoriteGame>, String> {
    let cookie = state
        .vault
        .lock()
        .await
        .get_any_valid_account()
        .map(|a| a.security_token);
    let (name, universe_id, icon_url) = state
        .roblox
        .get_game_details(cookie.as_deref(), place_id)
        .await
        .unwrap_or_else(|_| (format!("Place #{place_id}"), None, None));

    state
        .vault
        .lock()
        .await
        .upsert_favorite(FavoriteGame {
            place_id,
            universe_id,
            name,
            icon_url,
            private_server: private_server.filter(|s| !s.trim().is_empty()),
            added_at: Utc::now().to_rfc3339(),
        })
        .map_err(err_str)
}

#[tauri::command]
pub async fn remove_favorite(
    state: State<'_, Arc<AppState>>,
    place_id: i64,
) -> Result<Vec<FavoriteGame>, String> {
    state
        .vault
        .lock()
        .await
        .remove_favorite(place_id)
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_recents(state: State<'_, Arc<AppState>>) -> Result<Vec<RecentGame>, String> {
    Ok(state.vault.lock().await.recents())
}

// ---------- Account Utilities ----------

#[tauri::command]
pub async fn unlock_account_pin(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    pin: String,
) -> Result<String, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    state
        .roblox
        .unlock_pin(&acc.security_token, &pin)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn set_account_display_name(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    display_name: String,
) -> Result<AccountView, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    state
        .roblox
        .set_display_name(&acc.security_token, acc.user_id, &display_name)
        .await
        .map_err(err_str)?;
    let mut vault = state.vault.lock().await;
    let _ = vault.update_account_runtime(
        &acc.id,
        None,
        None,
        None,
        Some(display_name),
        None,
        None,
        None,
        None,
    );
    Ok(AccountView::from(&vault.get_account(&acc.id).map_err(err_str)?))
}

#[tauri::command]
pub async fn set_account_follow_privacy(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    privacy: String,
) -> Result<String, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    state
        .roblox
        .set_follow_privacy(&acc.security_token, &privacy)
        .await
        .map_err(err_str)?;
    Ok(format!("Updated Follow Privacy to {privacy}"))
}

#[tauri::command]
pub async fn send_friend_request_cmd(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    target_username: String,
) -> Result<String, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    state
        .roblox
        .send_friend_request(&acc.security_token, &target_username)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn block_user_cmd(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    target_username: String,
    unblock: bool,
) -> Result<String, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    state
        .roblox
        .block_or_unblock_user(&acc.security_token, &target_username, unblock)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn sign_out_other_sessions_cmd(
    state: State<'_, Arc<AppState>>,
    account_id: String,
) -> Result<String, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    let new_cookie = state
        .roblox
        .sign_out_other_sessions(&acc.security_token)
        .await
        .map_err(err_str)?;
    if let Some(c) = new_cookie {
        let _ = state.vault.lock().await.update_account_runtime(
            &acc.id,
            Some(true),
            None,
            None,
            None,
            None,
            None,
            Some(c),
            None,
        );
        Ok("Signed out all other sessions and rotated cookie cleanly".into())
    } else {
        Ok("Signed out all other sessions (re-login may be needed if cookie was invalidated)".into())
    }
}

#[tauri::command]
pub async fn approve_quick_login_cmd(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    code: String,
) -> Result<String, String> {
    let acc = state
        .vault
        .lock()
        .await
        .get_account(&account_id)
        .map_err(err_str)?;
    state
        .roblox
        .approve_quick_login_code(&acc.security_token, &code)
        .await
        .map_err(err_str)
}

// ---------- Live Instances, Window Tiling & Protection ----------

#[tauri::command]
pub async fn list_running_instances(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<RunningInstance>, String> {
    let accounts = state
        .vault
        .lock()
        .await
        .accounts_cloned()
        .unwrap_or_default();
    tokio::task::spawn_blocking(move || crate::win32::list_roblox_instances(&accounts))
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn focus_instance_window(hwnd: isize) -> Result<(), String> {
    tokio::task::spawn_blocking(move || crate::win32::focus_window(hwnd))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn kill_instance_process(pid: u32) -> Result<(), String> {
    tokio::task::spawn_blocking(move || crate::win32::kill_process(pid))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn kill_all_instances(state: State<'_, Arc<AppState>>) -> Result<usize, String> {
    let instances = list_running_instances(state).await?;
    let mut killed = 0usize;
    for inst in instances {
        if crate::win32::kill_process(inst.pid).is_ok() {
            killed += 1;
        }
    }
    Ok(killed)
}

#[tauri::command]
pub async fn tile_instances(
    state: State<'_, Arc<AppState>>,
    columns: Option<u32>,
    padding: Option<i32>,
) -> Result<usize, String> {
    let accounts = state
        .vault
        .lock()
        .await
        .accounts_cloned()
        .unwrap_or_default();
    let pad = padding.unwrap_or(6);
    tokio::task::spawn_blocking(move || crate::win32::tile_roblox_windows(&accounts, columns, pad))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn save_instance_positions(state: State<'_, Arc<AppState>>) -> Result<usize, String> {
    let accounts = state.vault.lock().await.accounts_cloned().map_err(err_str)?;
    let instances = tokio::task::spawn_blocking(move || crate::win32::list_roblox_instances(&accounts))
        .await
        .map_err(err_str)?;
    let mut saved = 0usize;
    let mut vault = state.vault.lock().await;
    for inst in instances {
        if let (Some(acc_id), Some(rect)) = (inst.account_id, inst.rect) {
            if vault
                .update_account_runtime(&acc_id, None, None, None, None, None, None, None, Some(rect))
                .is_ok()
            {
                saved += 1;
            }
        }
    }
    Ok(saved)
}

#[tauri::command]
pub async fn get_protection_status(
    state: State<'_, Arc<AppState>>,
) -> Result<SystemProtectionStatus, String> {
    Ok(state.protection.lock().await.status())
}

// ---------- FastFlags / FPS Cap ----------

#[tauri::command]
pub async fn get_fast_flags_state(
    state: State<'_, Arc<AppState>>,
) -> Result<FastFlagsState, String> {
    let settings = state.vault.lock().await.settings();
    Ok(fastflags::inspect_fast_flags(&settings))
}

#[tauri::command]
pub async fn save_and_apply_fast_flags(
    state: State<'_, Arc<AppState>>,
    unlock_fps: bool,
    max_fps: u32,
    custom_flags_json: String,
    apply_now: bool,
) -> Result<FastFlagsState, String> {
    // Validate JSON syntax before saving
    let parsed: serde_json::Value =
        serde_json::from_str(&custom_flags_json).map_err(|e| format!("Invalid JSON: {e}"))?;
    if !parsed.is_object() {
        return Err("Custom FastFlags must be a JSON object (`{ ... }`)".into());
    }

    let settings = {
        let mut vault = state.vault.lock().await;
        let mut s = vault.settings();
        s.unlock_fps = unlock_fps;
        s.max_fps = max_fps.clamp(15, 2400);
        s.custom_fast_flags = serde_json::to_string_pretty(&parsed).unwrap_or(custom_flags_json);
        vault.save_settings(s).map_err(err_str)?
    };

    if apply_now {
        fastflags::apply_fast_flags(&settings, None).map_err(err_str)?;
    }
    Ok(fastflags::inspect_fast_flags(&settings))
}

#[tauri::command]
pub async fn reset_fast_flags(state: State<'_, Arc<AppState>>) -> Result<FastFlagsState, String> {
    fastflags::reset_fast_flags_file().map_err(err_str)?;
    let settings = state.vault.lock().await.settings();
    Ok(fastflags::inspect_fast_flags(&settings))
}

// ---------- Settings & Hardened Local REST API ----------

#[tauri::command]
pub async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<AppSettings, String> {
    Ok(state.vault.lock().await.settings())
}

#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let saved = state
        .vault
        .lock()
        .await
        .save_settings(settings)
        .map_err(err_str)?;
    {
        let mut prot = state.protection.lock().await;
        prot.set_multi_roblox(saved.multi_roblox);
        prot.set_cookie_lock_773(saved.cookie_lock_773);
    }
    let app_for_hotkey = app.clone();
    let state_for_hotkey = Arc::clone(&state);
    let enable_hotkey = saved.enable_global_tile_hotkey;
    let hotkey_str = saved.tile_hotkey.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = tray::sync_global_tile_hotkey(
            &app_for_hotkey,
            state_for_hotkey,
            enable_hotkey,
            &hotkey_str,
        );
    });
    Ok(saved)
}

#[tauri::command]
pub async fn get_local_api_status(
    state: State<'_, Arc<AppState>>,
) -> Result<LocalApiStatus, String> {
    let cfg = state.vault.lock().await.settings().local_api;
    Ok(state.local_api.lock().await.status(cfg))
}

#[tauri::command]
pub async fn regenerate_local_api_token(
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    let raw_token = generate_api_token();
    let hash = sha256_hex(&raw_token);
    let prefix = format!("{}...", &raw_token[..12]);
    let mut vault = state.vault.lock().await;
    let mut s = vault.settings();
    s.local_api.token_sha256 = Some(hash);
    s.local_api.token_prefix = Some(prefix);
    vault.save_settings(s).map_err(err_str)?;
    Ok(raw_token)
}

#[tauri::command]
pub async fn configure_local_api(
    state: State<'_, Arc<AppState>>,
    config: LocalApiConfig,
) -> Result<LocalApiStatus, String> {
    let saved_cfg = {
        let mut vault = state.vault.lock().await;
        let mut s = vault.settings();
        // Preserve existing hashed token if caller didn't alter it
        let mut merged = config;
        if merged.token_sha256.is_none() {
            merged.token_sha256 = s.local_api.token_sha256.clone();
            merged.token_prefix = s.local_api.token_prefix.clone();
        }
        s.local_api = merged.clone();
        vault.save_settings(s).map_err(err_str)?;
        merged
    };

    let mut api = state.local_api.lock().await;
    if saved_cfg.enabled {
        api.start(Arc::clone(&state), saved_cfg.port)
            .await
            .map_err(err_str)?;
    } else {
        api.stop();
    }
    Ok(api.status(saved_cfg))
}

// ---------- GitHub Auto-Updater ----------

#[tauri::command]
pub async fn check_for_updates(
    state: State<'_, Arc<AppState>>,
) -> Result<UpdateCheckResult, String> {
    let settings = state.vault.lock().await.settings();
    let include_pre = settings.update_channel.eq_ignore_ascii_case("prerelease");
    updater::check_github_updates(include_pre)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn skip_update_version(
    state: State<'_, Arc<AppState>>,
    version: Option<String>,
) -> Result<AppSettings, String> {
    let mut vault = state.vault.lock().await;
    let mut s = vault.settings();
    s.skipped_update_version = version;
    vault.save_settings(s).map_err(err_str)
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    download_url: String,
    asset_name: Option<String>,
    asset_kind: String,
    expected_sha256: Option<String>,
) -> Result<String, String> {
    let updates_dir = state.vault.lock().await.updates_dir().to_path_buf();
    updater::download_and_apply_github_update(
        &app,
        &updates_dir,
        &download_url,
        asset_name.as_deref(),
        &asset_kind,
        expected_sha256.as_deref(),
    )
    .await
    .map_err(err_str)
}

// ---------- Launch Squads / Presets ----------

#[tauri::command]
pub async fn list_squads(state: State<'_, Arc<AppState>>) -> Result<Vec<LaunchSquad>, String> {
    Ok(state.vault.lock().await.squads())
}

#[tauri::command]
pub async fn save_squad(
    state: State<'_, Arc<AppState>>,
    squad: LaunchSquad,
) -> Result<Vec<LaunchSquad>, String> {
    state
        .vault
        .lock()
        .await
        .upsert_squad(squad)
        .map_err(err_str)
}

#[tauri::command]
pub async fn delete_squad(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<Vec<LaunchSquad>, String> {
    state.vault.lock().await.remove_squad(&id).map_err(err_str)
}

#[tauri::command]
pub async fn launch_squad(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<Vec<LaunchOutcome>, String> {
    let squad = state.vault.lock().await.get_squad(&id).map_err(err_str)?;
    if squad.account_ids.is_empty() {
        return Err("This squad has no accounts assigned".into());
    }

    // Apply optional per-squad FPS cap before launching
    if let Some(fps) = squad.override_fps {
        let mut s = state.vault.lock().await.settings();
        s.unlock_fps = true;
        s.max_fps = fps;
        let _ = fastflags::apply_fast_flags(&s, None);
    }

    let req = LaunchRequest {
        account_ids: squad.account_ids.clone(),
        place_id: squad.place_id,
        job_id: squad.job_id.clone(),
        vip_link: squad.vip_link.clone(),
        follow_username: squad.follow_username.clone(),
        shuffle_server: squad.shuffle_server,
        shuffle_lowest: squad.shuffle_lowest,
    };

    let outcomes = execute_launch(&state, req).await?;
    let _ = state.vault.lock().await.touch_squad_launched(&id);

    // Pause watchdog sessions for this squad if squad opted out
    if !squad.enable_watchdog {
        let mut wd = state.watchdog.lock().await;
        for acc_id in &squad.account_ids {
            wd.unwatch(acc_id);
        }
    }

    // Optional automatic window tiling once the squad's windows open
    if squad.auto_tile {
        let tile_state = Arc::clone(&state);
        let expected_count = outcomes.iter().filter(|o| o.success).count();
        let cols = squad.tile_columns;
        if expected_count > 0 {
            tokio::spawn(async move {
                for _ in 0..25 {
                    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                    let accounts = tile_state
                        .vault
                        .lock()
                        .await
                        .accounts_cloned()
                        .unwrap_or_default();
                    let ready = tokio::task::spawn_blocking({
                        let a = accounts.clone();
                        move || {
                            crate::win32::list_roblox_instances(&a)
                                .into_iter()
                                .filter(|i| i.hwnd != 0)
                                .count()
                        }
                    })
                    .await
                    .unwrap_or(0);
                    if ready >= expected_count {
                        let _ = tokio::task::spawn_blocking(move || {
                            crate::win32::tile_roblox_windows(&accounts, cols, 6)
                        })
                        .await;
                        break;
                    }
                }
            });
        }
    }

    Ok(outcomes)
}

// ---------- Crash & Disconnect Watchdog ----------

#[tauri::command]
pub async fn get_watchdog_status(
    state: State<'_, Arc<AppState>>,
) -> Result<WatchdogStatusSnapshot, String> {
    let cfg = state.vault.lock().await.settings().watchdog;
    let wd = state.watchdog.lock().await;
    Ok(wd.snapshot(cfg.enabled, cfg.max_retries))
}

#[tauri::command]
pub async fn set_watchdog_session_paused(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    paused: bool,
) -> Result<WatchdogStatusSnapshot, String> {
    let cfg = state.vault.lock().await.settings().watchdog;
    let mut wd = state.watchdog.lock().await;
    wd.set_paused(&account_id, paused);
    Ok(wd.snapshot(cfg.enabled, cfg.max_retries))
}

#[tauri::command]
pub async fn unwatch_session(
    state: State<'_, Arc<AppState>>,
    account_id: String,
) -> Result<WatchdogStatusSnapshot, String> {
    let cfg = state.vault.lock().await.settings().watchdog;
    let mut wd = state.watchdog.lock().await;
    wd.unwatch(&account_id);
    Ok(wd.snapshot(cfg.enabled, cfg.max_retries))
}

#[tauri::command]
pub async fn clear_watchdog_sessions(
    state: State<'_, Arc<AppState>>,
) -> Result<WatchdogStatusSnapshot, String> {
    let cfg = state.vault.lock().await.settings().watchdog;
    let mut wd = state.watchdog.lock().await;
    wd.clear_all();
    Ok(wd.snapshot(cfg.enabled, cfg.max_retries))
}

#[tauri::command]
pub async fn force_rejoin_session(
    state: State<'_, Arc<AppState>>,
    account_id: String,
) -> Result<Vec<LaunchOutcome>, String> {
    let req = {
        let wd = state.watchdog.lock().await;
        wd.build_rejoin_request(&account_id)
            .ok_or_else(|| "Session is not currently tracked by Watchdog".to_string())?
            .1
    };
    execute_launch_internal(&state, req, false).await
}

#[tauri::command]
pub async fn quit_application(app: AppHandle) -> Result<(), String> {
    app.exit(0);
    Ok(())
}

// ---------- System Suite, Native DLL Telemetry, Themes & Diagnostics ----------

#[tauri::command]
pub async fn get_system_telemetry(
    state: State<'_, Arc<AppState>>,
) -> Result<SystemTelemetrySnapshot, String> {
    let layout = state.vault.lock().await.layout().clone();
    tokio::task::spawn_blocking(move || system_suite::collect_telemetry(&layout))
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_themes(state: State<'_, Arc<AppState>>) -> Result<Vec<ThemeDescriptor>, String> {
    let layout = state.vault.lock().await.layout().clone();
    Ok(system_suite::list_themes(&layout))
}

#[tauri::command]
pub async fn read_system_log(
    state: State<'_, Arc<AppState>>,
    name: String,
    max_lines: Option<usize>,
) -> Result<LogFileContent, String> {
    let layout = state.vault.lock().await.layout().clone();
    system_suite::read_log_file(&layout, &name, max_lines.unwrap_or(150)).map_err(err_str)
}

#[tauri::command]
pub async fn verify_install_integrity(
    state: State<'_, Arc<AppState>>,
) -> Result<IntegrityReport, String> {
    let layout = state.vault.lock().await.layout().clone();
    tokio::task::spawn_blocking(move || system_suite::verify_integrity(&layout))
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn export_diagnostics_bundle(
    state: State<'_, Arc<AppState>>,
) -> Result<DiagnosticsExportResult, String> {
    let (layout, settings) = {
        let vault = state.vault.lock().await;
        (vault.layout().clone(), vault.settings())
    };
    tokio::task::spawn_blocking(move || system_suite::export_diagnostics(&layout, &settings))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn open_program_folder(
    state: State<'_, Arc<AppState>>,
    subfolder: Option<String>,
) -> Result<String, String> {
    let layout = state.vault.lock().await.layout().clone();
    system_suite::open_program_folder(&layout, subfolder.as_deref()).map_err(err_str)
}

#[tauri::command]
pub async fn play_ui_sound(
    state: State<'_, Arc<AppState>>,
    cue: String,
) -> Result<(), String> {
    let (layout, enabled) = {
        let vault = state.vault.lock().await;
        (vault.layout().clone(), vault.settings().enable_sound_effects)
    };
    if enabled {
        system_suite::play_sound_cue(&layout, &cue);
    }
    Ok(())
}
