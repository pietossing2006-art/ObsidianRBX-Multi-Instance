import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { api } from "./api";
import type {
  AccountView,
  AppSettings,
  FavoriteGame,
  LaunchSquad,
  LocalApiStatus,
  NavTab,
  RecentGame,
  RunningInstance,
  SystemProtectionStatus,
  SystemTelemetrySnapshot,
  ThemeDescriptor,
  ToastMessage,
  UpdateCheckResult,
  VaultMode,
  VaultStatus,
  WatchdogStatusSnapshot,
} from "./types";
import { TitleBar } from "./components/TitleBar";
import { StatusBar } from "./components/StatusBar";
import { CommandPalette } from "./components/CommandPalette";
import { LockScreen } from "./components/LockScreen";
import { Sidebar } from "./components/Sidebar";
import { DashboardView } from "./components/DashboardView";
import { AccountsView } from "./components/AccountsView";
import { SquadsView } from "./components/SquadsView";
import { AddAccountModal } from "./components/AddAccountModal";
import { ServerBrowserView } from "./components/ServerBrowserView";
import { InstancesView } from "./components/InstancesView";
import { FastFlagsView } from "./components/FastFlagsView";
import { LocalApiView } from "./components/LocalApiView";
import { SystemView } from "./components/SystemView";
import { SettingsView } from "./components/SettingsView";
import { UpdateModal } from "./components/UpdateModal";

function windowRectEqual(
  a: { x: number; y: number; width: number; height: number } | null,
  b: { x: number; y: number; width: number; height: number } | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function instancesEqual(a: RunningInstance[], b: RunningInstance[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.pid !== y.pid ||
      x.hwnd !== y.hwnd ||
      x.windowTitle !== y.windowTitle ||
      x.memoryMb !== y.memoryMb ||
      x.trackerId !== y.trackerId ||
      x.accountId !== y.accountId ||
      x.username !== y.username ||
      x.commandLinePresent !== y.commandLinePresent ||
      !windowRectEqual(x.rect, y.rect)
    ) {
      return false;
    }
  }
  return true;
}

function watchdogEqual(
  a: WatchdogStatusSnapshot | null,
  b: WatchdogStatusSnapshot | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.enabled !== b.enabled ||
    a.sessions.length !== b.sessions.length ||
    a.logs.length !== b.logs.length
  ) {
    return false;
  }
  for (let i = 0; i < a.sessions.length; i++) {
    const x = a.sessions[i];
    const y = b.sessions[i];
    if (
      x.accountId !== y.accountId ||
      x.username !== y.username ||
      x.browserTrackerId !== y.browserTrackerId ||
      x.placeId !== y.placeId ||
      x.jobId !== y.jobId ||
      x.vipLink !== y.vipLink ||
      x.followUsername !== y.followUsername ||
      x.status !== y.status ||
      x.paused !== y.paused ||
      x.retriesUsed !== y.retriesUsed ||
      x.maxRetries !== y.maxRetries ||
      x.pid !== y.pid ||
      x.logFile !== y.logFile ||
      x.lastEvent !== y.lastEvent ||
      x.launchedAt !== y.launchedAt
    ) {
      return false;
    }
  }
  for (let i = 0; i < a.logs.length; i++) {
    const x = a.logs[i];
    const y = b.logs[i];
    if (
      x.timestamp !== y.timestamp ||
      x.level !== y.level ||
      x.username !== y.username ||
      x.message !== y.message
    ) {
      return false;
    }
  }
  return true;
}

function telemetryEqual(
  a: SystemTelemetrySnapshot | null,
  b: SystemTelemetrySnapshot | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.installMode === b.installMode &&
    a.installRoot === b.installRoot &&
    a.webviewCacheDir === b.webviewCacheDir &&
    a.guardDllLoaded === b.guardDllLoaded &&
    a.guardDllVersion === b.guardDllVersion &&
    a.cliPresent === b.cliPresent &&
    a.systemRamTotalMb === b.systemRamTotalMb &&
    a.systemRamAvailMb === b.systemRamAvailMb &&
    a.systemRamUsedPct === b.systemRamUsedPct &&
    a.cpuCores === b.cpuCores &&
    a.robloxProcessCount === b.robloxProcessCount &&
    a.installedFileCount === b.installedFileCount &&
    a.installedTotalMb === b.installedTotalMb
  );
}

function accountsEqual(a: AccountView[], b: AccountView[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.userId !== y.userId ||
      x.username !== y.username ||
      x.displayName !== y.displayName ||
      x.alias !== y.alias ||
      x.description !== y.description ||
      x.group !== y.group ||
      x.browserTrackerId !== y.browserTrackerId ||
      x.valid !== y.valid ||
      x.hasCookie !== y.hasCookie ||
      x.robux !== y.robux ||
      x.avatarUrl !== y.avatarUrl ||
      x.region !== y.region ||
      x.lastUse !== y.lastUse ||
      x.createdAt !== y.createdAt ||
      x.maxFps !== y.maxFps ||
      x.tags.length !== y.tags.length ||
      !windowRectEqual(x.windowRect, y.windowRect)
    ) {
      return false;
    }
    for (let t = 0; t < x.tags.length; t++) {
      if (x.tags[t] !== y.tags[t]) return false;
    }
    const px = x.presence;
    const py = y.presence;
    if (px !== py) {
      if (
        !px ||
        !py ||
        px.userId !== py.userId ||
        px.presenceType !== py.presenceType ||
        px.lastLocation !== py.lastLocation ||
        px.placeId !== py.placeId ||
        px.rootPlaceId !== py.rootPlaceId ||
        px.gameId !== py.gameId ||
        px.universeId !== py.universeId ||
        px.lastOnline !== py.lastOnline
      ) {
        return false;
      }
    }
    const fkX = Object.keys(x.fields);
    const fkY = Object.keys(y.fields);
    if (fkX.length !== fkY.length) return false;
    for (let k = 0; k < fkX.length; k++) {
      const key = fkX[k];
      if (x.fields[key] !== y.fields[key]) return false;
    }
  }
  return true;
}

export default function App() {
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null);
  const [appVersion, setAppVersion] = useState("1.4.0");
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");

  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [squads, setSquads] = useState<LaunchSquad[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectingAccount, setInspectingAccount] = useState<AccountView | null>(null);

  const [instances, setInstances] = useState<RunningInstance[]>([]);
  const [watchdog, setWatchdog] = useState<WatchdogStatusSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetrySnapshot | null>(null);
  const [themes, setThemes] = useState<ThemeDescriptor[]>([]);
  const [protection, setProtection] = useState<SystemProtectionStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [apiStatus, setApiStatus] = useState<LocalApiStatus | null>(null);
  const [favorites, setFavorites] = useState<FavoriteGame[]>([]);
  const [recents, setRecents] = useState<RecentGame[]>([]);
  const [showPalette, setShowPalette] = useState(false);

  // Quick Launch shared state
  const [placeId, setPlaceId] = useState("");
  const [jobId, setJobId] = useState("");
  const [vipLink, setVipLink] = useState("");
  const [followUser, setFollowUser] = useState("");
  const [launching, setLaunching] = useState(false);

  const [addModalTab, setAddModalTab] = useState<"login" | "cookie" | "ram" | null>(null);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pageVisible, setPageVisible] = useState<boolean>(() => !document.hidden);

  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;
  const vaultUnlockedRef = useRef<boolean>(false);
  vaultUnlockedRef.current = Boolean(vaultStatus?.unlocked);
  const presMsRef = useRef<number>(30_000);
  const lastPresencePollRef = useRef<number>(0);
  const instInFlightRef = useRef<boolean>(false);
  const wdInFlightRef = useRef<boolean>(false);
  const telInFlightRef = useRef<boolean>(false);
  const presInFlightRef = useRef<boolean>(false);

  const setInstancesIfChanged = useCallback((next: RunningInstance[]) => {
    setInstances((prev) => (instancesEqual(prev, next) ? prev : next));
  }, []);

  const setWatchdogIfChanged = useCallback((next: WatchdogStatusSnapshot) => {
    setWatchdog((prev) => (watchdogEqual(prev, next) ? prev : next));
  }, []);

  const setTelemetryIfChanged = useCallback((next: SystemTelemetrySnapshot | null) => {
    setTelemetry((prev) => (telemetryEqual(prev, next) ? prev : next));
  }, []);

  const setAccountsIfChanged = useCallback((next: AccountView[]) => {
    setAccounts((prev) => (accountsEqual(prev, next) ? prev : next));
    setInspectingAccount((prev) => {
      if (!prev) return null;
      const found = next.find((a) => a.id === prev.id) ?? null;
      return found && accountsEqual([prev], [found]) ? prev : found;
    });
  }, []);

  const pollInstances = useCallback(() => {
    if (instInFlightRef.current) return Promise.resolve();
    instInFlightRef.current = true;
    return api
      .listRunningInstances()
      .then(setInstancesIfChanged)
      .catch(() => {})
      .finally(() => {
        instInFlightRef.current = false;
      });
  }, [setInstancesIfChanged]);

  const pollWatchdog = useCallback(() => {
    if (wdInFlightRef.current) return Promise.resolve();
    wdInFlightRef.current = true;
    return api
      .getWatchdogStatus()
      .then(setWatchdogIfChanged)
      .catch(() => {})
      .finally(() => {
        wdInFlightRef.current = false;
      });
  }, [setWatchdogIfChanged]);

  const pollTelemetry = useCallback(() => {
    if (telInFlightRef.current) return Promise.resolve();
    telInFlightRef.current = true;
    return api
      .getSystemTelemetry()
      .then(setTelemetryIfChanged)
      .catch(() => {})
      .finally(() => {
        telInFlightRef.current = false;
      });
  }, [setTelemetryIfChanged]);

  const pollPresence = useCallback(() => {
    if (presInFlightRef.current) return Promise.resolve();
    presInFlightRef.current = true;
    lastPresencePollRef.current = Date.now();
    return api
      .refreshPresenceAndAvatars()
      .then(setAccountsIfChanged)
      .catch(() => {})
      .finally(() => {
        presInFlightRef.current = false;
      });
  }, [setAccountsIfChanged]);

  const pushToast = useCallback(
    (kind: ToastMessage["kind"], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, kind, title, detail }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const loadWorkspaceData = useCallback(
    async (preloaded?: {
      settings?: AppSettings;
      themes?: ThemeDescriptor[];
      telemetry?: SystemTelemetrySnapshot | null;
    }) => {
      const [accs, sqs, insts, wd, tel, thms, prot, cfg, favs, recs, apiStat] = await Promise.all([
        api.listAccounts(),
        api.listSquads(),
        api.listRunningInstances(),
        api.getWatchdogStatus(),
        preloaded?.telemetry !== undefined
          ? Promise.resolve(preloaded.telemetry)
          : api.getSystemTelemetry(),
        preloaded?.themes !== undefined ? Promise.resolve(preloaded.themes) : api.listThemes(),
        api.getProtectionStatus(),
        preloaded?.settings !== undefined ? Promise.resolve(preloaded.settings) : api.getSettings(),
        api.listFavorites(),
        api.listRecents(),
        api.getLocalApiStatus(),
      ]);
      setAccountsIfChanged(accs);
      setSquads(sqs);
      setInstancesIfChanged(insts);
      setWatchdogIfChanged(wd);
      setTelemetryIfChanged(tel);
      setThemes(thms);
      setProtection(prot);
      setSettings(cfg);
      setFavorites(favs);
      setRecents(recs);
      setApiStatus(apiStat);
      setPlaceId((cur) => cur || cfg.savedPlaceId || "");
      setJobId((cur) => cur || cfg.savedJobId || "");
      setFollowUser((cur) => cur || cfg.savedFollowUser || "");
    },
    [setAccountsIfChanged, setInstancesIfChanged, setWatchdogIfChanged, setTelemetryIfChanged]
  );

  // Initial boot + immediate startup auto-update check (works even on Lock Screen)
  useEffect(() => {
    (async () => {
      try {
        const [vs, cfg, thms, tel, ver] = await Promise.all([
          api.getVaultStatus(),
          api.getSettings(),
          api.listThemes().catch(() => []),
          api.getSystemTelemetry().catch(() => null),
          getVersion().catch(() => "1.4.0"),
        ]);
        setAppVersion(ver);
        setVaultStatus(vs);
        setSettings(cfg);
        setThemes(thms);
        setTelemetryIfChanged(tel);
        if (vs.unlocked) {
          await loadWorkspaceData({ settings: cfg, themes: thms, telemetry: tel });
          pollPresence();
        }
        // Always automatically check GitHub Releases on launch and popup modal immediately if newer
        api
          .checkForUpdates()
          .then((res) => {
            setUpdateCheck(res);
            if (
              res.updateAvailable &&
              res.latestVersion &&
              res.latestVersion !== cfg.skippedUpdateVersion
            ) {
              setShowUpdateModal(true);
            }
          })
          .catch(() => {});
      } catch (err) {
        pushToast("error", "Startup Error", String(err));
      } finally {
        setBooting(false);
      }
    })();
  }, [loadWorkspaceData, pollPresence, pushToast, setTelemetryIfChanged]);

  const checkUpdates = useCallback(async (): Promise<UpdateCheckResult | null> => {
    try {
      const res = await api.checkForUpdates();
      setUpdateCheck(res);
      return res;
    } catch (err) {
      pushToast("error", "GitHub update check failed", String(err));
      return null;
    }
  }, [pushToast]);

  // Apply selected Studio theme CSS variables live
  useEffect(() => {
    const activeId = settings?.themeId || "obsidian-amethyst";
    const active = themes.find((t) => t.id === activeId);
    if (!active) return;
    const root = document.documentElement.style;
    root.setProperty("--accent-primary", active.accentPrimary);
    root.setProperty("--accent-secondary", active.accentSecondary);
    root.setProperty("--accent-glow", active.accentGlow);
    root.setProperty("--accent-glow-secondary", active.accentGlowSecondary);
    root.setProperty("--surface-bg", active.surfaceBg);
  }, [settings?.themeId, themes]);

  // Global Ctrl+K Command Palette shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && vaultStatus?.unlocked) {
        e.preventDefault();
        setShowPalette((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [vaultStatus?.unlocked]);

  // Compute decoupled scalar polling cadences so tab switches never starve unrelated timers
  const isUnlocked = Boolean(vaultStatus?.unlocked);
  const instMs =
    activeTab === "instances"
      ? 4000
      : activeTab === "dashboard" || activeTab === "accounts"
      ? 6000
      : 10000;
  const telMs = activeTab === "system" ? 10000 : 20000;
  const presMs = Math.max(10, settings?.presencePollSecs ?? 30) * 1000;
  presMsRef.current = presMs;

  // Track window visibility once; pause all UI timers when hidden/minimized to tray and sync on restore
  useEffect(() => {
    const onVisibilityChange = () => {
      const visible = !document.hidden;
      setPageVisible(visible);
      if (visible && vaultUnlockedRef.current) {
        pollInstances();
        pollTelemetry();
        if (activeTabRef.current === "instances" || activeTabRef.current === "dashboard") {
          pollWatchdog();
        }
        if (Date.now() - lastPresencePollRef.current >= presMsRef.current) {
          pollPresence();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [pollInstances, pollWatchdog, pollTelemetry, pollPresence]);

  // Instances (+ Watchdog when viewing Instances tab) polling — only restarts when instMs changes
  useEffect(() => {
    if (!isUnlocked || !pageVisible) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      pollInstances();
      if (activeTabRef.current === "instances" || activeTabRef.current === "dashboard") {
        pollWatchdog();
      }
    }, instMs);
    return () => window.clearInterval(timer);
  }, [isUnlocked, pageVisible, instMs, pollInstances, pollWatchdog]);

  // System telemetry polling — only restarts when entering/leaving System tab (telMs changes)
  useEffect(() => {
    if (!isUnlocked || !pageVisible) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      pollTelemetry();
    }, telMs);
    return () => window.clearInterval(timer);
  }, [isUnlocked, pageVisible, telMs, pollTelemetry]);

  // Presence & avatar polling — completely independent of activeTab so tab switches never reset it
  useEffect(() => {
    if (!isUnlocked || !pageVisible) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      pollPresence();
    }, presMs);
    return () => window.clearInterval(timer);
  }, [isUnlocked, pageVisible, presMs, pollPresence]);

  // Immediate on-demand sync when navigating to live monitoring or system diagnostics tabs
  useEffect(() => {
    if (!vaultStatus?.unlocked || document.hidden) return;
    if (activeTab === "instances" || activeTab === "dashboard") {
      pollInstances();
      pollWatchdog();
    } else if (activeTab === "system") {
      pollTelemetry();
    }
  }, [activeTab, vaultStatus?.unlocked, pollInstances, pollWatchdog, pollTelemetry]);

  // Listen for instant sync events emitted by the native System Tray menu
  useEffect(() => {
    let unlistenLock: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;
    listen("obsidian://vault-locked", async () => {
      const st = await api.getVaultStatus().catch(() => null);
      if (st) setVaultStatus(st);
      setAccounts([]);
      setSquads([]);
      setWatchdog(null);
      setSelectedIds([]);
      setInspectingAccount(null);
    }).then((fn) => {
      unlistenLock = fn;
    });
    listen<boolean>("obsidian://settings-changed", async (ev) => {
      api.getSettings().then(setSettings).catch(() => {});
      pollWatchdog();
      pushToast(
        "info",
        ev.payload ? "Watchdog Armed (Tray)" : "Watchdog Paused (Tray)"
      );
    }).then((fn) => {
      unlistenSettings = fn;
    });
    return () => {
      unlistenLock?.();
      unlistenSettings?.();
    };
  }, [pushToast, pollWatchdog]);

  // Idle auto-lock timer
  const autoLockMinutes = settings?.autoLockMinutes ?? 0;
  useEffect(() => {
    if (!vaultStatus?.unlocked || autoLockMinutes <= 0) return;
    let lastActivity = Date.now();
    const bump = () => {
      const now = Date.now();
      if (now - lastActivity > 1000) {
        lastActivity = now;
      }
    };
    window.addEventListener("mousemove", bump, { passive: true });
    window.addEventListener("keydown", bump, { passive: true });
    const check = window.setInterval(async () => {
      if (Date.now() - lastActivity > autoLockMinutes * 60_000) {
        const st = await api.lockVault();
        setVaultStatus(st);
        setAccounts([]);
        setSelectedIds([]);
      }
    }, 15_000);
    return () => {
      window.removeEventListener("mousemove", bump);
      window.removeEventListener("keydown", bump);
      window.clearInterval(check);
    };
  }, [vaultStatus?.unlocked, autoLockMinutes]);

  const handleInitVault = useCallback(
    async (mode: VaultMode, password: string | null) => {
      const st = await api.initVault(mode, password);
      setVaultStatus(st);
      await loadWorkspaceData();
      pushToast("success", "Vault Initialized", "Your encrypted ObsidianRBX vault is ready.");
    },
    [loadWorkspaceData, pushToast]
  );

  const handleUnlockVault = useCallback(
    async (password: string | null) => {
      const st = await api.unlockVault(password);
      setVaultStatus(st);
      await loadWorkspaceData();
      pollPresence();
    },
    [loadWorkspaceData, pollPresence]
  );

  const handleLockVault = useCallback(async () => {
    const st = await api.lockVault();
    setVaultStatus(st);
    setAccounts([]);
    setSquads([]);
    setWatchdog(null);
    setSelectedIds([]);
    setInspectingAccount(null);
    pushToast("info", "Vault Locked", "Decrypted cookies zeroized from memory.");
  }, [pushToast]);

  const handleOpenBrowser = useCallback(
    async (account: AccountView) => {
      try {
        await api.openAccountBrowser(account.id);
        pushToast(
          "info",
          `Opened Browser for ${account.alias || account.username}`,
          "Isolated incognito WebView2 pre-authenticated with this account."
        );
      } catch (err) {
        pushToast("error", "Could not open account browser", String(err));
      }
    },
    [pushToast]
  );

  const handleLaunchSquad = useCallback(
    async (squad: LaunchSquad) => {
      setLaunching(true);
      try {
        const outcomes = await api.launchSquad(squad.id);
        const okCount = outcomes.filter((o) => o.success).length;
        const failList = outcomes.filter((o) => !o.success);
        if (okCount > 0) {
          pushToast(
            "success",
            `Squad "${squad.name}" Launched (${okCount}/${outcomes.length})`,
            squad.autoTile
              ? "Auto-tile will arrange windows once clients appear."
              : outcomes
                  .filter((o) => o.success)
                  .map((o) => o.username)
                  .slice(0, 3)
                  .join(", ")
          );
        }
        if (failList.length > 0) {
          pushToast(
            "error",
            `${failList.length} squad member(s) failed`,
            failList.map((f) => `${f.username}: ${f.message}`).slice(0, 2).join(" | ")
          );
        }
        api.listSquads().then(setSquads).catch(() => {});
        api.listRecents().then(setRecents).catch(() => {});
        pollWatchdog();
        window.setTimeout(() => {
          pollInstances();
          pollWatchdog();
        }, 2500);
      } catch (err) {
        pushToast("error", "Squad Launch Error", String(err));
      } finally {
        setLaunching(false);
      }
    },
    [pollInstances, pollWatchdog, pushToast]
  );

  const handleLaunch = useCallback(
    async (opts?: {
      ids?: string[];
      overridePlace?: number;
      overrideJob?: string;
      overrideVip?: string;
      shuffle?: boolean;
      lowest?: boolean;
    }) => {
      const targetIds =
        opts?.ids && opts.ids.length > 0
          ? opts.ids
          : selectedIds.length > 0
          ? selectedIds
          : accounts.length > 0
          ? [accounts[0].id]
          : [];
      if (targetIds.length === 0) {
        pushToast("error", "No accounts available", "Add or import an account first.");
        return;
      }

      const parsedPlace = opts?.overridePlace ?? (parseInt(placeId.trim(), 10) || null);
      const finalJob = opts?.overrideJob ?? (jobId.trim() || null);
      const finalVip = opts?.overrideVip ?? (vipLink.trim() || null);
      const finalFollow =
        !opts?.overridePlace && !opts?.overrideJob && !opts?.overrideVip
          ? followUser.trim() || null
          : null;

      if (!parsedPlace && !finalVip && !finalFollow) {
        pushToast("error", "Missing Launch Target", "Enter a Place ID, VIP link, or Follow username.");
        return;
      }

      setLaunching(true);
      try {
        const outcomes = await api.launchAccounts({
          accountIds: targetIds,
          placeId: parsedPlace,
          jobId: finalJob,
          vipLink: finalVip,
          followUsername: finalFollow,
          shuffleServer: opts?.shuffle ?? false,
          shuffleLowest: opts?.lowest ?? false,
        });

        const okCount = outcomes.filter((o) => o.success).length;
        const failList = outcomes.filter((o) => !o.success);
        if (okCount > 0) {
          pushToast(
            "success",
            `Launched ${okCount}/${outcomes.length} account(s)`,
            outcomes
              .filter((o) => o.success)
              .map((o) => `${o.username}: ${o.message}`)
              .slice(0, 2)
              .join(" | ")
          );
        }
        if (failList.length > 0) {
          pushToast(
            "error",
            `${failList.length} launch(es) failed`,
            failList.map((f) => `${f.username}: ${f.message}`).slice(0, 2).join(" | ")
          );
        }

        // Persist last used PlaceID & refresh recents/instances
        if (settings && (placeId !== settings.savedPlaceId || jobId !== settings.savedJobId)) {
          const nextCfg = {
            ...settings,
            savedPlaceId: placeId,
            savedJobId: jobId,
            savedFollowUser: followUser,
          };
          api.updateSettings(nextCfg).then(setSettings).catch(() => {});
        }
        api.listRecents().then(setRecents).catch(() => {});
        pollWatchdog();
        window.setTimeout(() => {
          pollInstances();
          pollWatchdog();
        }, 2500);
      } catch (err) {
        pushToast("error", "Launch Error", String(err));
      } finally {
        setLaunching(false);
      }
    },
    [
      accounts,
      followUser,
      jobId,
      placeId,
      pollInstances,
      pollWatchdog,
      pushToast,
      selectedIds,
      settings,
      vipLink,
    ]
  );

  const handleSkipVersion = useCallback(
    async (version: string) => {
      try {
        const updated = await api.skipUpdateVersion(version);
        setSettings(updated);
        pushToast("info", `Skipped v${version}`, "You will be notified when the next version releases.");
      } catch (err) {
        pushToast("error", "Could not save skipped version", String(err));
      }
    },
    [pushToast]
  );

  const handleQuickSelectTheme = useCallback(
    async (themeId: string) => {
      if (!settings) return;
      try {
        const saved = await api.updateSettings({ ...settings, themeId });
        setSettings(saved);
      } catch (err) {
        pushToast("error", "Theme switch failed", String(err));
      }
    },
    [pushToast, settings]
  );

  const handleOpenCommandPalette = useCallback(() => setShowPalette(true), []);
  const handleOpenUpdateModal = useCallback(() => setShowUpdateModal(true), []);
  const handleOpenAddModal = useCallback(
    (tab: "login" | "cookie" | "ram" = "login") => setAddModalTab(tab),
    []
  );
  const handleToggleSelect = useCallback(
    (id: string) =>
      setSelectedIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      ),
    []
  );
  const handleTileWindows = useCallback(async () => {
    try {
      const n = await api.tileInstances(undefined, 6);
      if (n > 0) {
        pushToast("success", "Windows Tiled", `Arranged ${n} active Roblox client(s).`);
      } else {
        pushToast("info", "No Roblox Windows to Tile", "Launch at least one account first.");
      }
    } catch (err) {
      pushToast("error", "Window Tiling Failed", String(err));
    }
  }, [pushToast]);
  const handleRefreshAll = useCallback(async () => {
    const [updated, inst, wd] = await Promise.all([
      api.refreshAccountsHealth(),
      api.listRunningInstances(),
      api.getWatchdogStatus(),
    ]);
    setAccountsIfChanged(updated);
    setInstancesIfChanged(inst);
    setWatchdogIfChanged(wd);
    pushToast("success", "Live Data Refreshed");
  }, [pushToast, setAccountsIfChanged, setInstancesIfChanged, setWatchdogIfChanged]);
  const handleRefreshHealth = useCallback(
    async (ids?: string[]) => {
      const updated = await api.refreshAccountsHealth(ids);
      setAccountsIfChanged(updated);
      pushToast("success", "Session Health Checked");
    },
    [pushToast, setAccountsIfChanged]
  );
  const handleDeleteSelected = useCallback(
    async (ids: string[]) => {
      const removed = await api.removeAccounts(ids);
      setSelectedIds((prev) => prev.filter((x) => !ids.includes(x)));
      const next = await api.listAccounts();
      setAccountsIfChanged(next);
      pushToast("info", `Removed ${removed} account(s) from vault`);
    },
    [pushToast, setAccountsIfChanged]
  );
  const handleLaunchSelected = useCallback(
    (ids?: string[]) => handleLaunch({ ids }),
    [handleLaunch]
  );
  const handleJoinServer = useCallback(
    (pid: number, jid?: string, vipAccess?: string) => {
      const normalizedVip =
        vipAccess && /^https?:\/\//i.test(vipAccess.trim()) ? vipAccess.trim() : undefined;
      return handleLaunch({
        overridePlace: pid,
        overrideJob: jid,
        overrideVip: normalizedVip,
      });
    },
    [handleLaunch]
  );
  const handleInspectFromPalette = useCallback((acc: AccountView) => {
    setInspectingAccount(acc);
    setActiveTab("accounts");
  }, []);
  const handleCloseInspector = useCallback(() => setInspectingAccount(null), []);
  const handleFocusInstance = useCallback(
    async (hwnd: number) => {
      try {
        await api.focusInstanceWindow(hwnd);
      } catch (err) {
        pushToast("error", "Focus failed", String(err));
      }
    },
    [pushToast]
  );
  const handleKillInstance = useCallback(
    async (pid: number) => {
      try {
        await api.killInstanceProcess(pid);
        await pollInstances();
        pushToast("info", `Closed PID ${pid}`);
      } catch (err) {
        pushToast("error", "Kill failed", String(err));
      }
    },
    [pollInstances, pushToast]
  );
  const handleToggleWatchdog = useCallback(
    async (enabled: boolean) => {
      if (!settings) return;
      try {
        const saved = await api.updateSettings({
          ...settings,
          watchdog: { ...settings.watchdog, enabled },
        });
        setSettings(saved);
        const wd = await api.getWatchdogStatus();
        setWatchdogIfChanged(wd);
        pushToast(
          "info",
          enabled ? "Watchdog Armed" : "Watchdog Paused",
          enabled
            ? "Crash & disconnect auto-rejoin monitoring is active."
            : "Auto-rejoin monitoring paused."
        );
      } catch (err) {
        pushToast("error", "Watchdog toggle failed", String(err));
      }
    },
    [pushToast, setWatchdogIfChanged, settings]
  );
  const handleRefreshInstances = useCallback(async () => {
    await Promise.all([pollInstances(), pollWatchdog()]);
  }, [pollInstances, pollWatchdog]);
  const handleRefreshTelemetry = useCallback(async () => {
    await pollTelemetry();
  }, [pollTelemetry]);
  const handleOpenFolder = useCallback(() => {
    api
      .openProgramFolder()
      .catch((err) => pushToast("error", "Open folder failed", String(err)));
  }, [pushToast]);
  const handleNavigateSystem = useCallback(() => setActiveTab("system"), []);
  const handleNavigateApi = useCallback(() => setActiveTab("api"), []);

  const activeTheme = useMemo(
    () => themes.find((t) => t.id === (settings?.themeId || "obsidian-amethyst")) ?? null,
    [themes, settings?.themeId]
  );

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-zinc-400">
        Loading ObsidianRBX...
      </div>
    );
  }

  if (!vaultStatus || !vaultStatus.unlocked) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden">
        <TitleBar
          appVersion={appVersion}
          unlocked={false}
          runningCount={0}
          watchdogEnabled={false}
          telemetry={telemetry}
        />
        <div className="flex-1 overflow-y-auto">
          <LockScreen
            status={
              vaultStatus ?? {
                exists: false,
                unlocked: false,
                mode: null,
                accountCount: 0,
                vaultPath: "",
                ramDetectedPath: null,
              }
            }
            onInit={handleInitVault}
            onUnlock={handleUnlockVault}
          />
        </div>
        {showUpdateModal && updateCheck && (
          <UpdateModal
            update={updateCheck}
            onClose={() => setShowUpdateModal(false)}
            onSkipVersion={handleSkipVersion}
            onToast={pushToast}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden">
      <TitleBar
        appVersion={appVersion}
        unlocked={true}
        runningCount={instances.length}
        watchdogEnabled={watchdog?.enabled ?? settings?.watchdog.enabled ?? false}
        telemetry={telemetry}
        onOpenCommandPalette={handleOpenCommandPalette}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          appVersion={appVersion}
          accountCount={accounts.length}
          squadCount={squads.length}
          runningCount={instances.length}
          watchdogEnabled={watchdog?.enabled ?? settings?.watchdog.enabled ?? false}
          apiRunning={apiStatus?.running ?? false}
          protection={protection}
          availableUpdate={updateCheck}
          onOpenUpdateModal={handleOpenUpdateModal}
          onLockVault={handleLockVault}
        />

        <main className="flex-1 h-full overflow-y-auto px-8 py-6">
          <div className="max-w-[1540px] mx-auto">
          {activeTab === "dashboard" && (
            <DashboardView
              accounts={accounts}
              squads={squads}
              selectedIds={selectedIds}
              instances={instances}
              watchdog={watchdog}
              favorites={favorites}
              recents={recents}
              vaultStatus={vaultStatus}
              placeId={placeId}
              jobId={jobId}
              vipLink={vipLink}
              followUser={followUser}
              onChangePlaceId={setPlaceId}
              onChangeJobId={setJobId}
              onChangeVipLink={setVipLink}
              onChangeFollowUser={setFollowUser}
              onQuickLaunch={handleLaunch}
              onLaunchSquad={handleLaunchSquad}
              onTileWindows={handleTileWindows}
              onFocusInstance={handleFocusInstance}
              onKillInstance={handleKillInstance}
              onOpenAddModal={handleOpenAddModal}
              onNavigate={setActiveTab}
              onRefreshAll={handleRefreshAll}
              launching={launching}
            />
          )}

          {activeTab === "accounts" && (
            <AccountsView
              accounts={accounts}
              instances={instances}
              selectedIds={selectedIds}
              inspectingAccount={inspectingAccount}
              onToggleSelect={handleToggleSelect}
              onSelectAll={setSelectedIds}
              onInspect={setInspectingAccount}
              onCloseInspector={handleCloseInspector}
              onAccountUpdated={loadWorkspaceData}
              onOpenBrowser={handleOpenBrowser}
              onLaunchSelected={handleLaunchSelected}
              onRefreshHealth={handleRefreshHealth}
              onDeleteSelected={handleDeleteSelected}
              onOpenAddModal={handleOpenAddModal}
              placeId={placeId}
              vipLink={vipLink}
              followUser={followUser}
              onChangePlaceId={setPlaceId}
              onChangeVipLink={setVipLink}
              onSquadsChanged={setSquads}
              onToast={pushToast}
              launching={launching}
            />
          )}

          {activeTab === "squads" && (
            <SquadsView
              squads={squads}
              accounts={accounts}
              onSquadsChanged={setSquads}
              onLaunchSquad={handleLaunchSquad}
              launching={launching}
              onToast={pushToast}
            />
          )}

          {activeTab === "servers" && (
            <ServerBrowserView
              placeId={placeId}
              onChangePlaceId={setPlaceId}
              favorites={favorites}
              recents={recents}
              accounts={accounts}
              selectedIds={selectedIds}
              onFavoritesChanged={setFavorites}
              selectedAccountCount={selectedIds.length}
              onJoinServer={handleJoinServer}
              onToast={pushToast}
            />
          )}

          {activeTab === "instances" && (
            <InstancesView
              instances={instances}
              accounts={accounts}
              watchdog={watchdog}
              watchdogEnabled={watchdog?.enabled ?? settings?.watchdog.enabled ?? false}
              tileHotkey={
                settings?.enableGlobalTileHotkey ? settings.tileHotkey : "Disabled"
              }
              onRefresh={handleRefreshInstances}
              onWatchdogUpdated={setWatchdogIfChanged}
              onToggleWatchdog={handleToggleWatchdog}
              onToast={pushToast}
            />
          )}

          {activeTab === "fastflags" && <FastFlagsView onToast={pushToast} />}

          {activeTab === "api" && (
            <LocalApiView onStatusChanged={setApiStatus} onToast={pushToast} />
          )}

          {activeTab === "system" && (
            <SystemView
              telemetry={telemetry}
              onRefreshTelemetry={handleRefreshTelemetry}
              onToast={pushToast}
            />
          )}

          {activeTab === "settings" && settings && (
            <SettingsView
              appVersion={appVersion}
              settings={settings}
              themes={themes}
              vaultStatus={vaultStatus}
              protection={protection}
              lastUpdateCheck={updateCheck}
              onSaveSettings={async (next) => {
                const saved = await api.updateSettings(next);
                setSettings(saved);
                const [prot, wd] = await Promise.all([
                  api.getProtectionStatus(),
                  api.getWatchdogStatus(),
                ]);
                setProtection(prot);
                setWatchdogIfChanged(wd);
              }}
              onQuickSelectTheme={handleQuickSelectTheme}
              onVaultStatusChanged={setVaultStatus}
              onOpenRamImporter={() => setAddModalTab("ram")}
              onCheckUpdates={checkUpdates}
              onOpenUpdateModal={handleOpenUpdateModal}
              onToast={pushToast}
            />
          )}
          </div>
        </main>
      </div>

      <StatusBar
        telemetry={telemetry}
        instances={instances}
        activeTheme={activeTheme}
        themes={themes}
        tileHotkey={settings?.enableGlobalTileHotkey ? settings.tileHotkey : "Off"}
        apiRunning={apiStatus?.running ?? false}
        onSelectTheme={handleQuickSelectTheme}
        onTileWindows={handleTileWindows}
        onOpenFolder={handleOpenFolder}
        onNavigateSystem={handleNavigateSystem}
        onNavigateApi={handleNavigateApi}
      />

      {/* Modals & Drawers */}
      {showPalette && (
        <CommandPalette
          accounts={accounts}
          squads={squads}
          themes={themes}
          onClose={() => setShowPalette(false)}
          onNavigate={setActiveTab}
          onLaunchSquad={handleLaunchSquad}
          onOpenBrowser={handleOpenBrowser}
          onInspectAccount={handleInspectFromPalette}
          onTileWindows={async () => {
            const n = await api.tileInstances(undefined, 6);
            pushToast("success", "Windows Tiled", `Arranged ${n} active Roblox client(s).`);
          }}
          onOpenProgramFolder={() => {
            api.openProgramFolder().catch(() => {});
          }}
          onExportDiagnostics={async () => {
            try {
              const res = await api.exportDiagnosticsBundle();
              pushToast("success", "Diagnostics Exported", res.path);
            } catch (err) {
              pushToast("error", "Export failed", String(err));
            }
          }}
          onCheckUpdates={async () => {
            const res = await checkUpdates();
            if (res?.updateAvailable) setShowPalette(false);
            if (res?.updateAvailable) setShowUpdateModal(true);
            else if (res?.status === "up_to_date") {
              pushToast("success", "Up to Date", res.message ?? "Latest release installed.");
            }
          }}
          onSelectTheme={handleQuickSelectTheme}
          onLockVault={handleLockVault}
        />
      )}
      {addModalTab && (
        <AddAccountModal
          initialTab={addModalTab}
          detectedRamPath={vaultStatus.ramDetectedPath}
          onClose={() => setAddModalTab(null)}
          onSuccess={async (msg) => {
            await loadWorkspaceData();
            pollPresence();
            pushToast("success", "Account Vault Updated", msg);
          }}
        />
      )}

      {showUpdateModal && updateCheck && (
        <UpdateModal
          update={updateCheck}
          onClose={() => setShowUpdateModal(false)}
          onSkipVersion={handleSkipVersion}
          onToast={pushToast}
        />
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-10 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto glass-panel rounded-2xl px-4 py-3 flex items-start gap-3 border ${
              t.kind === "success"
                ? "border-emerald-400/30"
                : t.kind === "error"
                ? "border-rose-400/35"
                : "border-accent"
            }`}
          >
            {t.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : t.kind === "error" ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">{t.title}</div>
              {t.detail && (
                <div className="text-[11px] text-zinc-400 mt-0.5 break-words">{t.detail}</div>
              )}
            </div>
            <button
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
