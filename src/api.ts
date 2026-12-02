import { invoke } from "@tauri-apps/api/core";
import type {
  AccountView,
  AppSettings,
  BulkImportReport,
  DiagnosticsExportResult,
  FastFlagsState,
  FavoriteGame,
  GameSearchItem,
  ImportResult,
  IntegrityReport,
  LaunchOutcome,
  LaunchRequest,
  LaunchSquad,
  LocalApiConfig,
  LocalApiStatus,
  LogFileContent,
  RecentGame,
  RunningInstance,
  ServerPageResponse,
  ServerRegionResult,
  SystemProtectionStatus,
  SystemTelemetrySnapshot,
  ThemeDescriptor,
  UpdateCheckResult,
  VaultMode,
  VaultStatus,
  WatchdogStatusSnapshot,
} from "./types";

export const api = {
  // Vault
  getVaultStatus: () => invoke<VaultStatus>("get_vault_status"),
  initVault: (mode: VaultMode, password: string | null) =>
    invoke<VaultStatus>("init_vault", { mode, password }),
  unlockVault: (password: string | null) =>
    invoke<VaultStatus>("unlock_vault", { password }),
  lockVault: () => invoke<VaultStatus>("lock_vault"),
  changeVaultEncryption: (mode: VaultMode, password: string | null) =>
    invoke<VaultStatus>("change_vault_encryption", { mode, password }),

  // Accounts
  listAccounts: () => invoke<AccountView[]>("list_accounts"),
  addAccountByCookie: (cookie: string, group?: string, alias?: string) =>
    invoke<AccountView>("add_account_by_cookie", {
      cookie,
      group: group || null,
      alias: alias || null,
    }),
  bulkAddCookies: (cookiesText: string, group?: string) =>
    invoke<BulkImportReport>("bulk_add_cookies", {
      cookiesText,
      group: group || null,
    }),
  updateAccountMetadata: (params: {
    id: string;
    alias?: string;
    description?: string;
    group?: string;
    tags?: string[];
    maxFps?: number | null;
    fields?: Record<string, string>;
  }) => invoke<AccountView>("update_account_metadata", params),
  removeAccounts: (ids: string[]) => invoke<number>("remove_accounts", { ids }),
  revealAccountCookie: (id: string) =>
    invoke<string>("reveal_account_cookie", { id }),
  checkLegacyRamLocked: (path: string) =>
    invoke<boolean>("check_legacy_ram_locked", { path }),
  importLegacyRamVault: (path: string, password: string | null) =>
    invoke<ImportResult>("import_legacy_ram_vault", { path, password }),

  // Native WebView2 Login & Isolated Account Browser
  openRobloxLogin: () => invoke<void>("open_roblox_login"),
  captureRobloxLogin: (group?: string) =>
    invoke<AccountView | null>("capture_roblox_login", { group: group || null }),
  closeRobloxLogin: () => invoke<void>("close_roblox_login"),
  openAccountBrowser: (accountId: string, targetUrl?: string) =>
    invoke<void>("open_account_browser", {
      accountId,
      targetUrl: targetUrl || null,
    }),

  // Presence & Health
  refreshAccountsHealth: (accountIds?: string[]) =>
    invoke<AccountView[]>("refresh_accounts_health", {
      accountIds: accountIds && accountIds.length > 0 ? accountIds : null,
    }),
  refreshPresenceAndAvatars: () =>
    invoke<AccountView[]>("refresh_presence_and_avatars"),

  // Launching
  launchAccounts: (request: LaunchRequest) =>
    invoke<LaunchOutcome[]>("launch_accounts", { request }),

  // Server Browser & Games
  searchGames: (query: string) => invoke<GameSearchItem[]>("search_games", { query }),
  fetchServers: (params: {
    placeId: number;
    sortAsc: boolean;
    cursor: string | null;
    excludeFull: boolean;
    privateServers: boolean;
  }) => invoke<ServerPageResponse>("fetch_servers", params),
  resolveServerRegion: (placeId: number, jobId: string) =>
    invoke<ServerRegionResult>("resolve_server_region", { placeId, jobId }),
  listFavorites: () => invoke<FavoriteGame[]>("list_favorites"),
  addFavorite: (placeId: number, privateServer?: string) =>
    invoke<FavoriteGame[]>("add_favorite", {
      placeId,
      privateServer: privateServer || null,
    }),
  removeFavorite: (placeId: number) =>
    invoke<FavoriteGame[]>("remove_favorite", { placeId }),
  listRecents: () => invoke<RecentGame[]>("list_recents"),

  // Account Utilities
  unlockAccountPin: (accountId: string, pin: string) =>
    invoke<string>("unlock_account_pin", { accountId, pin }),
  setAccountDisplayName: (accountId: string, displayName: string) =>
    invoke<AccountView>("set_account_display_name", { accountId, displayName }),
  setAccountFollowPrivacy: (accountId: string, privacy: string) =>
    invoke<string>("set_account_follow_privacy", { accountId, privacy }),
  sendFriendRequest: (accountId: string, targetUsername: string) =>
    invoke<string>("send_friend_request_cmd", { accountId, targetUsername }),
  blockUser: (accountId: string, targetUsername: string, unblock: boolean) =>
    invoke<string>("block_user_cmd", { accountId, targetUsername, unblock }),
  signOutOtherSessions: (accountId: string) =>
    invoke<string>("sign_out_other_sessions_cmd", { accountId }),
  approveQuickLogin: (accountId: string, code: string) =>
    invoke<string>("approve_quick_login_cmd", { accountId, code }),

  // Live Instances & Protection
  listRunningInstances: () => invoke<RunningInstance[]>("list_running_instances"),
  focusInstanceWindow: (hwnd: number) =>
    invoke<void>("focus_instance_window", { hwnd }),
  killInstanceProcess: (pid: number) =>
    invoke<void>("kill_instance_process", { pid }),
  killAllInstances: () => invoke<number>("kill_all_instances"),
  tileInstances: (columns?: number, padding?: number) =>
    invoke<number>("tile_instances", {
      columns: columns || null,
      padding: padding ?? 6,
    }),
  saveInstancePositions: () => invoke<number>("save_instance_positions"),
  getProtectionStatus: () => invoke<SystemProtectionStatus>("get_protection_status"),

  // FastFlags
  getFastFlagsState: () => invoke<FastFlagsState>("get_fast_flags_state"),
  saveAndApplyFastFlags: (params: {
    unlockFps: boolean;
    maxFps: number;
    customFlagsJson: string;
    applyNow: boolean;
  }) => invoke<FastFlagsState>("save_and_apply_fast_flags", params),
  resetFastFlags: () => invoke<FastFlagsState>("reset_fast_flags"),

  // Settings & Local API
  getSettings: () => invoke<AppSettings>("get_settings"),
  updateSettings: (settings: AppSettings) =>
    invoke<AppSettings>("update_settings", { settings }),
  getLocalApiStatus: () => invoke<LocalApiStatus>("get_local_api_status"),
  regenerateLocalApiToken: () => invoke<string>("regenerate_local_api_token"),
  configureLocalApi: (config: LocalApiConfig) =>
    invoke<LocalApiStatus>("configure_local_api", { config }),

  // GitHub Auto-Updater
  checkForUpdates: () => invoke<UpdateCheckResult>("check_for_updates"),
  skipUpdateVersion: (version: string | null) =>
    invoke<AppSettings>("skip_update_version", { version }),
  downloadAndInstallUpdate: (params: {
    downloadUrl: string;
    assetName: string | null;
    assetKind: string;
    expectedSha256: string | null;
  }) => invoke<string>("download_and_install_update", params),

  // Launch Squads
  listSquads: () => invoke<LaunchSquad[]>("list_squads"),
  saveSquad: (squad: LaunchSquad) => invoke<LaunchSquad[]>("save_squad", { squad }),
  deleteSquad: (id: string) => invoke<LaunchSquad[]>("delete_squad", { id }),
  launchSquad: (id: string) => invoke<LaunchOutcome[]>("launch_squad", { id }),

  // Crash & Disconnect Watchdog
  getWatchdogStatus: () => invoke<WatchdogStatusSnapshot>("get_watchdog_status"),
  setWatchdogSessionPaused: (accountId: string, paused: boolean) =>
    invoke<WatchdogStatusSnapshot>("set_watchdog_session_paused", { accountId, paused }),
  unwatchSession: (accountId: string) =>
    invoke<WatchdogStatusSnapshot>("unwatch_session", { accountId }),
  clearWatchdogSessions: () => invoke<WatchdogStatusSnapshot>("clear_watchdog_sessions"),
  forceRejoinSession: (accountId: string) =>
    invoke<LaunchOutcome[]>("force_rejoin_session", { accountId }),

  // Application lifecycle
  quitApplication: () => invoke<void>("quit_application"),

  // System Suite, Native DLL Telemetry, Themes & Diagnostics
  getSystemTelemetry: () => invoke<SystemTelemetrySnapshot>("get_system_telemetry"),
  listThemes: () => invoke<ThemeDescriptor[]>("list_themes"),
  readSystemLog: (name: string, maxLines = 150) =>
    invoke<LogFileContent>("read_system_log", { name, maxLines }),
  verifyInstallIntegrity: () => invoke<IntegrityReport>("verify_install_integrity"),
  exportDiagnosticsBundle: () => invoke<DiagnosticsExportResult>("export_diagnostics_bundle"),
  openProgramFolder: (subfolder?: string) =>
    invoke<string>("open_program_folder", { subfolder: subfolder ?? null }),
  playUiSound: (cue: "launch" | "rejoin" | "alert") =>
    invoke<void>("play_ui_sound", { cue }),
};
