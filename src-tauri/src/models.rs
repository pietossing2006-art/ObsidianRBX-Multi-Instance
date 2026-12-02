use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum VaultMode {
    Dpapi,
    Password,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub exists: bool,
    pub unlocked: bool,
    pub mode: Option<VaultMode>,
    pub account_count: usize,
    pub vault_path: String,
    pub ram_detected_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPresence {
    pub user_id: i64,
    pub presence_type: u8, // 0=Offline, 1=Online, 2=InGame, 3=InStudio
    pub last_location: Option<String>,
    pub place_id: Option<i64>,
    pub root_place_id: Option<i64>,
    pub game_id: Option<String>,
    pub universe_id: Option<i64>,
    pub last_online: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub user_id: i64,
    pub username: String,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub alias: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_group")]
    pub group: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub security_token: String,
    #[serde(default)]
    pub browser_tracker_id: String,
    #[serde(default = "default_true")]
    pub valid: bool,
    #[serde(default)]
    pub robux: Option<i64>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub last_use: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    #[serde(default)]
    pub max_fps: Option<u32>,
    #[serde(default)]
    pub window_rect: Option<WindowGeometry>,
    #[serde(skip)]
    pub presence: Option<UserPresence>,
}

fn default_group() -> String {
    "Default".to_string()
}

fn default_true() -> bool {
    true
}

/// Safe projection sent to the WebView UI (never leaks raw `.ROBLOSECURITY` cookies into DOM state).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountView {
    pub id: String,
    pub user_id: i64,
    pub username: String,
    pub display_name: Option<String>,
    pub alias: String,
    pub description: String,
    pub group: String,
    pub tags: Vec<String>,
    pub browser_tracker_id: String,
    pub valid: bool,
    pub has_cookie: bool,
    pub robux: Option<i64>,
    pub avatar_url: Option<String>,
    pub region: Option<String>,
    pub last_use: Option<String>,
    pub created_at: String,
    pub fields: BTreeMap<String, String>,
    pub max_fps: Option<u32>,
    pub window_rect: Option<WindowGeometry>,
    pub presence: Option<UserPresence>,
}

impl From<&Account> for AccountView {
    fn from(a: &Account) -> Self {
        Self {
            id: a.id.clone(),
            user_id: a.user_id,
            username: a.username.clone(),
            display_name: a.display_name.clone(),
            alias: a.alias.clone(),
            description: a.description.clone(),
            group: a.group.clone(),
            tags: a.tags.clone(),
            browser_tracker_id: a.browser_tracker_id.clone(),
            valid: a.valid,
            has_cookie: !a.security_token.is_empty(),
            robux: a.robux,
            avatar_url: a.avatar_url.clone(),
            region: a.region.clone(),
            last_use: a.last_use.clone(),
            created_at: a.created_at.clone(),
            fields: a.fields.clone(),
            max_fps: a.max_fps,
            window_rect: a.window_rect.clone(),
            presence: a.presence.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultPayload {
    pub accounts: Vec<Account>,
}

/// Legacy Roblox Account Manager `AccountData.json` item schema.
#[derive(Debug, Clone, Deserialize)]
pub struct LegacyRamAccount {
    #[serde(alias = "Valid", default)]
    pub valid: bool,
    #[serde(alias = "SecurityToken", default)]
    pub security_token: String,
    #[serde(alias = "Username", default)]
    pub username: String,
    #[serde(alias = "UserID", default)]
    pub user_id: i64,
    #[serde(alias = "Alias", default)]
    pub alias: Option<String>,
    #[serde(alias = "Description", default)]
    pub description: Option<String>,
    #[serde(alias = "Group", default)]
    pub group: Option<String>,
    #[serde(alias = "Fields", default)]
    pub fields: Option<BTreeMap<String, String>>,
    #[serde(alias = "BrowserTrackerID", default)]
    pub browser_tracker_id: Option<String>,
    #[serde(alias = "LastUse", default)]
    pub last_use: Option<String>,
    #[serde(alias = "Region", default)]
    pub region: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub imported: usize,
    pub updated: usize,
    pub skipped: usize,
    pub source_format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteGame {
    pub place_id: i64,
    pub universe_id: Option<i64>,
    pub name: String,
    pub icon_url: Option<String>,
    pub private_server: Option<String>,
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentGame {
    pub place_id: i64,
    pub name: String,
    pub icon_url: Option<String>,
    pub last_played: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerEntry {
    pub id: String,
    pub max_players: u32,
    pub playing: u32,
    pub fps: Option<f64>,
    pub ping: Option<i64>,
    pub player_tokens: Vec<String>,
    pub region: Option<String>,
    pub ip: Option<String>,
    pub measured_ping_ms: Option<u32>,
    pub is_vip: bool,
    pub vip_name: Option<String>,
    pub access_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerPageResponse {
    pub place_id: i64,
    pub game_name: Option<String>,
    pub game_icon: Option<String>,
    pub next_page_cursor: Option<String>,
    pub previous_page_cursor: Option<String>,
    pub servers: Vec<ServerEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInstance {
    pub pid: u32,
    pub hwnd: isize,
    pub window_title: String,
    pub memory_mb: u64,
    pub tracker_id: Option<String>,
    pub account_id: Option<String>,
    pub username: Option<String>,
    pub rect: Option<WindowGeometry>,
    pub command_line_present: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemProtectionStatus {
    pub multi_roblox_active: bool,
    pub multi_roblox_error: Option<String>,
    pub cookie_lock_773_active: bool,
    pub cookie_lock_773_path: Option<String>,
    pub cookie_lock_773_error: Option<String>,
    pub roblox_version_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FastFlagsState {
    pub roblox_version_dir: Option<String>,
    pub settings_file_path: Option<String>,
    pub unlock_fps: bool,
    pub max_fps: u32,
    pub custom_flags_json: String,
    pub current_file_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiConfig {
    pub enabled: bool,
    pub port: u16,
    pub token_sha256: Option<String>,
    pub token_prefix: Option<String>,
    pub allow_get_accounts: bool,
    pub allow_launch_account: bool,
    pub allow_account_editing: bool,
    pub allow_get_cookie: bool,
}

impl Default for LocalApiConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: 7963,
            token_sha256: None,
            token_prefix: None,
            allow_get_accounts: true,
            allow_launch_account: true,
            allow_account_editing: false,
            allow_get_cookie: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiStatus {
    pub running: bool,
    pub bind_address: String,
    pub config: LocalApiConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub multi_roblox: bool,
    pub cookie_lock_773: bool,
    pub auto_close_last_process: bool,
    pub remember_window_positions: bool,
    pub launch_delay_ms: u64,
    pub presence_poll_secs: u64,
    pub auto_lock_minutes: u64,
    pub unlock_fps: bool,
    pub max_fps: u32,
    pub custom_fast_flags: String,
    pub saved_place_id: String,
    pub saved_job_id: String,
    pub saved_follow_user: String,
    pub shuffle_join: bool,
    pub shuffle_lowest: bool,
    pub shuffle_page_count: u32,
    pub local_api: LocalApiConfig,
    #[serde(default = "default_update_channel")]
    pub update_channel: String,
    #[serde(default)]
    pub skipped_update_version: Option<String>,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default = "default_true")]
    pub enable_global_tile_hotkey: bool,
    #[serde(default = "default_tile_hotkey")]
    pub tile_hotkey: String,
    #[serde(default = "default_theme_id")]
    pub theme_id: String,
    #[serde(default = "default_true")]
    pub enable_sound_effects: bool,
    #[serde(default)]
    pub watchdog: WatchdogConfig,
}

fn default_update_channel() -> String {
    "stable".to_string()
}

fn default_tile_hotkey() -> String {
    "Ctrl+Shift+T".to_string()
}

fn default_theme_id() -> String {
    "obsidian-amethyst".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            multi_roblox: true,
            cookie_lock_773: true,
            auto_close_last_process: true,
            remember_window_positions: true,
            launch_delay_ms: 2000,
            presence_poll_secs: 30,
            auto_lock_minutes: 0,
            unlock_fps: false,
            max_fps: 240,
            custom_fast_flags: "{}".to_string(),
            saved_place_id: String::new(),
            saved_job_id: String::new(),
            saved_follow_user: String::new(),
            shuffle_join: false,
            shuffle_lowest: false,
            shuffle_page_count: 5,
            local_api: LocalApiConfig::default(),
            update_channel: "stable".to_string(),
            skipped_update_version: None,
            minimize_to_tray: true,
            enable_global_tile_hotkey: true,
            tile_hotkey: default_tile_hotkey(),
            theme_id: default_theme_id(),
            enable_sound_effects: true,
            watchdog: WatchdogConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchdogConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub relaunch_on_crash: bool,
    #[serde(default = "default_true")]
    pub relaunch_on_disconnect: bool,
    #[serde(default)]
    pub relaunch_on_home_app: bool,
    #[serde(default = "default_disconnect_timeout")]
    pub disconnect_timeout_secs: u64,
    #[serde(default = "default_relaunch_cooldown")]
    pub relaunch_cooldown_secs: u64,
    #[serde(default = "default_max_retries")]
    pub max_retries: u32,
}

fn default_disconnect_timeout() -> u64 {
    25
}
fn default_relaunch_cooldown() -> u64 {
    12
}
fn default_max_retries() -> u32 {
    5
}

impl Default for WatchdogConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            relaunch_on_crash: true,
            relaunch_on_disconnect: true,
            relaunch_on_home_app: false,
            disconnect_timeout_secs: default_disconnect_timeout(),
            relaunch_cooldown_secs: default_relaunch_cooldown(),
            max_retries: default_max_retries(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchedSessionView {
    pub account_id: String,
    pub username: String,
    pub browser_tracker_id: String,
    pub place_id: Option<i64>,
    pub job_id: Option<String>,
    pub vip_link: Option<String>,
    pub follow_username: Option<String>,
    pub status: String, // "Starting" | "Connected" | "Disconnected" | "Crashed" | "Relaunching" | "Paused" | "MaxRetries"
    pub paused: bool,
    pub retries_used: u32,
    pub max_retries: u32,
    pub pid: Option<u32>,
    pub log_file: Option<String>,
    pub last_event: String,
    pub launched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchdogLogEntry {
    pub timestamp: String,
    pub level: String, // "info" | "warn" | "success" | "error"
    pub username: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchdogStatusSnapshot {
    pub enabled: bool,
    pub sessions: Vec<WatchedSessionView>,
    pub logs: Vec<WatchdogLogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchSquad {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub account_ids: Vec<String>,
    pub place_id: Option<i64>,
    pub job_id: Option<String>,
    pub vip_link: Option<String>,
    pub follow_username: Option<String>,
    #[serde(default)]
    pub shuffle_server: bool,
    #[serde(default)]
    pub shuffle_lowest: bool,
    #[serde(default = "default_true")]
    pub auto_tile: bool,
    pub tile_columns: Option<u32>,
    pub override_fps: Option<u32>,
    #[serde(default = "default_true")]
    pub enable_watchdog: bool,
    pub last_launched: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub status: String, // "not_configured" | "up_to_date" | "update_available" | "error"
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_kind: Option<String>, // "installer" | "portable"
    pub asset_size: Option<u64>,
    pub expected_sha256: Option<String>,
    pub release_page_url: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub phase: String,
    pub percent: u8,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchRequest {
    pub account_ids: Vec<String>,
    pub place_id: Option<i64>,
    pub job_id: Option<String>,
    pub vip_link: Option<String>,
    pub follow_username: Option<String>,
    pub shuffle_server: bool,
    pub shuffle_lowest: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchOutcome {
    pub account_id: String,
    pub username: String,
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSearchItem {
    pub place_id: i64,
    pub universe_id: Option<i64>,
    pub name: String,
    pub creator_name: Option<String>,
    pub player_count: Option<i64>,
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeDescriptor {
    pub id: String,
    pub name: String,
    pub description: String,
    pub accent_primary: String,
    pub accent_secondary: String,
    pub accent_glow: String,
    pub accent_glow_secondary: String,
    pub surface_bg: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemTelemetrySnapshot {
    pub install_mode: String,
    pub install_root: String,
    pub webview_cache_dir: String,
    pub guard_dll_loaded: bool,
    pub guard_dll_version: Option<String>,
    pub cli_present: bool,
    pub system_ram_total_mb: u64,
    pub system_ram_avail_mb: u64,
    pub system_ram_used_pct: u8,
    pub cpu_cores: u32,
    pub roblox_process_count: u32,
    pub installed_file_count: usize,
    pub installed_total_mb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogFileContent {
    pub name: String,
    pub path: String,
    pub lines: Vec<String>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityFileStatus {
    pub path: String,
    pub status: String,
    pub expected_short: String,
    pub actual_short: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub manifest_present: bool,
    pub verified_count: usize,
    pub issue_count: usize,
    pub files: Vec<IntegrityFileStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportResult {
    pub path: String,
    pub size_bytes: u64,
}
