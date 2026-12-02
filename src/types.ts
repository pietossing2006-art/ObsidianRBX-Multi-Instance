export type VaultMode = "dpapi" | "password";

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  mode: VaultMode | null;
  accountCount: number;
  vaultPath: string;
  ramDetectedPath: string | null;
}

export interface WindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UserPresence {
  userId: number;
  presenceType: number; // 0=Offline, 1=Online, 2=InGame, 3=InStudio
  lastLocation: string | null;
  placeId: number | null;
  rootPlaceId: number | null;
  gameId: string | null;
  universeId: number | null;
  lastOnline: string | null;
}

export interface AccountView {
  id: string;
  userId: number;
  username: string;
  displayName: string | null;
  alias: string;
  description: string;
  group: string;
  tags: string[];
  browserTrackerId: string;
  valid: boolean;
  hasCookie: boolean;
  robux: number | null;
  avatarUrl: string | null;
  region: string | null;
  lastUse: string | null;
  createdAt: string;
  fields: Record<string, string>;
  maxFps: number | null;
  windowRect: WindowGeometry | null;
  presence: UserPresence | null;
}

export interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  sourceFormat: string;
}

export interface BulkImportReport {
  added: number;
  failed: number;
  errors: string[];
}

export interface FavoriteGame {
  placeId: number;
  universeId: number | null;
  name: string;
  iconUrl: string | null;
  privateServer: string | null;
  addedAt: string;
}

export interface RecentGame {
  placeId: number;
  name: string;
  iconUrl: string | null;
  lastPlayed: string;
}

export interface ServerEntry {
  id: string;
  maxPlayers: number;
  playing: number;
  fps: number | null;
  ping: number | null;
  playerTokens: string[];
  region: string | null;
  ip: string | null;
  measuredPingMs: number | null;
  isVip: boolean;
  vipName: string | null;
  accessCode: string | null;
}

export interface ServerPageResponse {
  placeId: number;
  gameName: string | null;
  gameIcon: string | null;
  nextPageCursor: string | null;
  previousPageCursor: string | null;
  servers: ServerEntry[];
}

export interface ServerRegionResult {
  jobId: string;
  ip: string | null;
  region: string;
  pingMs: number | null;
}

export interface GameSearchItem {
  placeId: number;
  universeId: number | null;
  name: string;
  creatorName: string | null;
  playerCount: number | null;
  iconUrl: string | null;
}

export interface RunningInstance {
  pid: number;
  hwnd: number;
  windowTitle: string;
  memoryMb: number;
  trackerId: string | null;
  accountId: string | null;
  username: string | null;
  rect: WindowGeometry | null;
  commandLinePresent: boolean;
}

export interface SystemProtectionStatus {
  multiRobloxActive: boolean;
  multiRobloxError: string | null;
  cookieLock773Active: boolean;
  cookieLock773Path: string | null;
  cookieLock773Error: string | null;
  robloxVersionDir: string | null;
}

export interface FastFlagsState {
  robloxVersionDir: string | null;
  settingsFilePath: string | null;
  unlockFps: boolean;
  maxFps: number;
  customFlagsJson: string;
  currentFileJson: string | null;
}

export interface LocalApiConfig {
  enabled: boolean;
  port: number;
  tokenSha256: string | null;
  tokenPrefix: string | null;
  allowGetAccounts: boolean;
  allowLaunchAccount: boolean;
  allowAccountEditing: boolean;
  allowGetCookie: boolean;
}

export interface LocalApiStatus {
  running: boolean;
  bindAddress: string;
  config: LocalApiConfig;
}

export interface AppSettings {
  multiRoblox: boolean;
  cookieLock773: boolean;
  autoCloseLastProcess: boolean;
  rememberWindowPositions: boolean;
  launchDelayMs: number;
  presencePollSecs: number;
  autoLockMinutes: number;
  unlockFps: boolean;
  maxFps: number;
  customFastFlags: string;
  savedPlaceId: string;
  savedJobId: string;
  savedFollowUser: string;
  shuffleJoin: boolean;
  shuffleLowest: boolean;
  shufflePageCount: number;
  localApi: LocalApiConfig;
  updateChannel: string;
  skippedUpdateVersion: string | null;
  minimizeToTray: boolean;
  enableGlobalTileHotkey: boolean;
  tileHotkey: string;
  themeId: string;
  enableSoundEffects: boolean;
  watchdog: WatchdogConfig;
}

export interface WatchdogConfig {
  enabled: boolean;
  relaunchOnCrash: boolean;
  relaunchOnDisconnect: boolean;
  relaunchOnHomeApp: boolean;
  disconnectTimeoutSecs: number;
  relaunchCooldownSecs: number;
  maxRetries: number;
}

export interface WatchedSessionView {
  accountId: string;
  username: string;
  browserTrackerId: string;
  placeId: number | null;
  jobId: string | null;
  vipLink: string | null;
  followUsername: string | null;
  status: string;
  paused: boolean;
  retriesUsed: number;
  maxRetries: number;
  pid: number | null;
  logFile: string | null;
  lastEvent: string;
  launchedAt: string;
}

export interface WatchdogLogEntry {
  timestamp: string;
  level: "info" | "warn" | "success" | "error" | string;
  username: string;
  message: string;
}

export interface WatchdogStatusSnapshot {
  enabled: boolean;
  sessions: WatchedSessionView[];
  logs: WatchdogLogEntry[];
}

export interface LaunchSquad {
  id: string;
  name: string;
  description: string;
  accountIds: string[];
  placeId: number | null;
  jobId: string | null;
  vipLink: string | null;
  followUsername: string | null;
  shuffleServer: boolean;
  shuffleLowest: boolean;
  autoTile: boolean;
  tileColumns: number | null;
  overrideFps: number | null;
  enableWatchdog: boolean;
  lastLaunched: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  status: "not_configured" | "up_to_date" | "update_available" | "error" | string;
  releaseName: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
  downloadUrl: string | null;
  assetName: string | null;
  assetKind: string | null;
  assetSize: number | null;
  expectedSha256: string | null;
  releasePageUrl: string | null;
  message: string | null;
}

export interface UpdateProgressEvent {
  phase: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
}

export interface LaunchRequest {
  accountIds: string[];
  placeId: number | null;
  jobId: string | null;
  vipLink: string | null;
  followUsername: string | null;
  shuffleServer: boolean;
  shuffleLowest: boolean;
}

export interface LaunchOutcome {
  accountId: string;
  username: string;
  success: boolean;
  message: string;
}

export interface ThemeDescriptor {
  id: string;
  name: string;
  description: string;
  accentPrimary: string;
  accentSecondary: string;
  accentGlow: string;
  accentGlowSecondary: string;
  surfaceBg: string;
}

export interface SystemTelemetrySnapshot {
  installMode: string;
  installRoot: string;
  webviewCacheDir: string;
  guardDllLoaded: boolean;
  guardDllVersion: string | null;
  cliPresent: boolean;
  systemRamTotalMb: number;
  systemRamAvailMb: number;
  systemRamUsedPct: number;
  cpuCores: number;
  robloxProcessCount: number;
  installedFileCount: number;
  installedTotalMb: number;
}

export interface LogFileContent {
  name: string;
  path: string;
  lines: string[];
  sizeBytes: number;
}

export interface IntegrityFileStatus {
  path: string;
  status: "verified" | "missing" | "mismatch" | "error" | string;
  expectedShort: string;
  actualShort: string | null;
}

export interface IntegrityReport {
  manifestPresent: boolean;
  verifiedCount: number;
  issueCount: number;
  files: IntegrityFileStatus[];
}

export interface DiagnosticsExportResult {
  path: string;
  sizeBytes: number;
}

export type NavTab =
  | "dashboard"
  | "accounts"
  | "squads"
  | "servers"
  | "instances"
  | "fastflags"
  | "api"
  | "system"
  | "settings";

export interface ToastMessage {
  id: string;
  kind: "success" | "error" | "info";
  title: string;
  detail?: string;
}
