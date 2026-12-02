import React, { useCallback, useEffect, useState } from "react";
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
  ToastMessage,
  UpdateCheckResult,
  VaultMode,
  VaultStatus,
  WatchdogStatusSnapshot,
} from "./types";
import { LockScreen } from "./components/LockScreen";
import { Sidebar } from "./components/Sidebar";
import { DashboardView } from "./components/DashboardView";
import { AccountsView } from "./components/AccountsView";
import { SquadsView } from "./components/SquadsView";
import { AccountInspector } from "./components/AccountInspector";
import { AddAccountModal } from "./components/AddAccountModal";
import { ServerBrowserView } from "./components/ServerBrowserView";
import { InstancesView } from "./components/InstancesView";
import { FastFlagsView } from "./components/FastFlagsView";
import { LocalApiView } from "./components/LocalApiView";
import { SettingsView } from "./components/SettingsView";
import { UpdateModal } from "./components/UpdateModal";

export default function App() {
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null);
  const [appVersion, setAppVersion] = useState("1.1.2");
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");

  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [squads, setSquads] = useState<LaunchSquad[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectingAccount, setInspectingAccount] = useState<AccountView | null>(null);

  const [instances, setInstances] = useState<RunningInstance[]>([]);
  const [watchdog, setWatchdog] = useState<WatchdogStatusSnapshot | null>(null);
  const [protection, setProtection] = useState<SystemProtectionStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [apiStatus, setApiStatus] = useState<LocalApiStatus | null>(null);
  const [favorites, setFavorites] = useState<FavoriteGame[]>([]);
  const [recents, setRecents] = useState<RecentGame[]>([]);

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

  const loadWorkspaceData = useCallback(async () => {
    const [accs, sqs, insts, wd, prot, cfg, favs, recs, apiStat] = await Promise.all([
      api.listAccounts(),
      api.listSquads(),
      api.listRunningInstances(),
      api.getWatchdogStatus(),
      api.getProtectionStatus(),
      api.getSettings(),
      api.listFavorites(),
      api.listRecents(),
      api.getLocalApiStatus(),
    ]);
    setAccounts(accs);
    setSquads(sqs);
    setInstances(insts);
    setWatchdog(wd);
    setProtection(prot);
    setSettings(cfg);
    setFavorites(favs);
    setRecents(recs);
    setApiStatus(apiStat);
    setPlaceId((cur) => cur || cfg.savedPlaceId || "");
    setJobId((cur) => cur || cfg.savedJobId || "");
    setFollowUser((cur) => cur || cfg.savedFollowUser || "");

    // Keep inspector synced with latest account object
    setInspectingAccount((prev) => (prev ? accs.find((a) => a.id === prev.id) ?? null : null));
  }, []);

  // Initial boot + immediate startup auto-update check (works even on Lock Screen)
  useEffect(() => {
    (async () => {
      try {
        const [vs, cfg, ver] = await Promise.all([
          api.getVaultStatus(),
          api.getSettings(),
          getVersion().catch(() => "1.1.2"),
        ]);
        setAppVersion(ver);
        setVaultStatus(vs);
        setSettings(cfg);
        if (vs.unlocked) {
          await loadWorkspaceData();
          api
            .refreshPresenceAndAvatars()
            .then(setAccounts)
            .catch(() => {});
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
  }, [loadWorkspaceData, pushToast]);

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

  // Live polling for Roblox instances & Watchdog (every 4s) and presence (per settings)
  useEffect(() => {
    if (!vaultStatus?.unlocked) return;
    const instTimer = window.setInterval(() => {
      api.listRunningInstances().then(setInstances).catch(() => {});
      api.getWatchdogStatus().then(setWatchdog).catch(() => {});
    }, 4000);

    const pollMs = Math.max(10, settings?.presencePollSecs ?? 30) * 1000;
    const presTimer = window.setInterval(() => {
      api.refreshPresenceAndAvatars().then(setAccounts).catch(() => {});
    }, pollMs);

    return () => {
      window.clearInterval(instTimer);
      window.clearInterval(presTimer);
    };
  }, [vaultStatus?.unlocked, settings?.presencePollSecs]);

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
      api.getWatchdogStatus().then(setWatchdog).catch(() => {});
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
  }, [pushToast]);

  // Idle auto-lock timer
  useEffect(() => {
    if (!vaultStatus?.unlocked || !settings || settings.autoLockMinutes <= 0) return;
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };
    window.addEventListener("mousemove", bump);
    window.addEventListener("keydown", bump);
    const check = window.setInterval(async () => {
      if (Date.now() - lastActivity > settings.autoLockMinutes * 60_000) {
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
  }, [vaultStatus?.unlocked, settings]);

  const handleInitVault = async (mode: VaultMode, password: string | null) => {
    const st = await api.initVault(mode, password);
    setVaultStatus(st);
    await loadWorkspaceData();
    pushToast("success", "Vault Initialized", "Your encrypted ObsidianRBX vault is ready.");
  };

  const handleUnlockVault = async (password: string | null) => {
    const st = await api.unlockVault(password);
    setVaultStatus(st);
    await loadWorkspaceData();
    api.refreshPresenceAndAvatars().then(setAccounts).catch(() => {});
  };

  const handleLockVault = async () => {
    const st = await api.lockVault();
    setVaultStatus(st);
    setAccounts([]);
    setSquads([]);
    setWatchdog(null);
    setSelectedIds([]);
    setInspectingAccount(null);
    pushToast("info", "Vault Locked", "Decrypted cookies zeroized from memory.");
  };

  const handleOpenBrowser = async (account: AccountView) => {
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
  };

  const handleLaunchSquad = async (squad: LaunchSquad) => {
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
      api.getWatchdogStatus().then(setWatchdog).catch(() => {});
      window.setTimeout(() => {
        api.listRunningInstances().then(setInstances).catch(() => {});
        api.getWatchdogStatus().then(setWatchdog).catch(() => {});
      }, 2500);
    } catch (err) {
      pushToast("error", "Squad Launch Error", String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleLaunch = async (opts?: {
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
    const finalFollow = !opts?.overridePlace && !opts?.overrideJob && !opts?.overrideVip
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
      api.getWatchdogStatus().then(setWatchdog).catch(() => {});
      window.setTimeout(() => {
        api.listRunningInstances().then(setInstances).catch(() => {});
        api.getWatchdogStatus().then(setWatchdog).catch(() => {});
      }, 2500);
    } catch (err) {
      pushToast("error", "Launch Error", String(err));
    } finally {
      setLaunching(false);
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-zinc-400">
        Loading ObsidianRBX...
      </div>
    );
  }

  const handleSkipVersion = async (version: string) => {
    try {
      const updated = await api.skipUpdateVersion(version);
      setSettings(updated);
      pushToast("info", `Skipped v${version}`, "You will be notified when the next version releases.");
    } catch (err) {
      pushToast("error", "Could not save skipped version", String(err));
    }
  };

  if (!vaultStatus || !vaultStatus.unlocked) {
    return (
      <>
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
        {showUpdateModal && updateCheck && (
          <UpdateModal
            update={updateCheck}
            onClose={() => setShowUpdateModal(false)}
            onSkipVersion={handleSkipVersion}
            onToast={pushToast}
          />
        )}
      </>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden">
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
        onOpenUpdateModal={() => setShowUpdateModal(true)}
        onLockVault={handleLockVault}
      />

      <main className="flex-1 h-screen overflow-y-auto px-7 py-6">
        <div className="max-w-7xl mx-auto">
          {activeTab === "dashboard" && (
            <DashboardView
              accounts={accounts}
              squads={squads}
              selectedIds={selectedIds}
              instances={instances}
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
              onTileWindows={async () => {
                const n = await api.tileInstances(undefined, 6);
                pushToast("success", "Windows Tiled", `Arranged ${n} active Roblox client(s).`);
              }}
              onOpenAddModal={(tab = "login") => setAddModalTab(tab)}
              onNavigate={setActiveTab}
              onRefreshAll={async () => {
                const updated = await api.refreshAccountsHealth();
                setAccounts(updated);
                const inst = await api.listRunningInstances();
                setInstances(inst);
                setWatchdog(await api.getWatchdogStatus());
                pushToast("success", "Live Data Refreshed");
              }}
              launching={launching}
            />
          )}

          {activeTab === "accounts" && (
            <AccountsView
              accounts={accounts}
              instances={instances}
              selectedIds={selectedIds}
              onToggleSelect={(id) =>
                setSelectedIds((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                )
              }
              onSelectAll={setSelectedIds}
              onInspect={setInspectingAccount}
              onOpenBrowser={handleOpenBrowser}
              onLaunchSelected={(ids) => handleLaunch({ ids })}
              onRefreshHealth={async (ids) => {
                const updated = await api.refreshAccountsHealth(ids);
                setAccounts(updated);
                pushToast("success", "Session Health Checked");
              }}
              onDeleteSelected={async (ids) => {
                const removed = await api.removeAccounts(ids);
                setSelectedIds((prev) => prev.filter((x) => !ids.includes(x)));
                const next = await api.listAccounts();
                setAccounts(next);
                pushToast("info", `Removed ${removed} account(s) from vault`);
              }}
              onOpenAddModal={(tab) => setAddModalTab(tab)}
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
              onFavoritesChanged={setFavorites}
              selectedAccountCount={selectedIds.length}
              onJoinServer={(pid, jid) =>
                handleLaunch({ overridePlace: pid, overrideJob: jid })
              }
              onToast={pushToast}
            />
          )}

          {activeTab === "instances" && (
            <InstancesView
              instances={instances}
              watchdog={watchdog}
              tileHotkey={
                settings?.enableGlobalTileHotkey ? settings.tileHotkey : "Disabled"
              }
              onRefresh={async () => {
                setInstances(await api.listRunningInstances());
                setWatchdog(await api.getWatchdogStatus());
              }}
              onWatchdogUpdated={setWatchdog}
              onToast={pushToast}
            />
          )}

          {activeTab === "fastflags" && <FastFlagsView onToast={pushToast} />}

          {activeTab === "api" && (
            <LocalApiView onStatusChanged={setApiStatus} onToast={pushToast} />
          )}

          {activeTab === "settings" && settings && (
            <SettingsView
              appVersion={appVersion}
              settings={settings}
              vaultStatus={vaultStatus}
              protection={protection}
              lastUpdateCheck={updateCheck}
              onSaveSettings={async (next) => {
                const saved = await api.updateSettings(next);
                setSettings(saved);
                setProtection(await api.getProtectionStatus());
                setWatchdog(await api.getWatchdogStatus());
              }}
              onVaultStatusChanged={setVaultStatus}
              onOpenRamImporter={() => setAddModalTab("ram")}
              onCheckUpdates={checkUpdates}
              onOpenUpdateModal={() => setShowUpdateModal(true)}
              onToast={pushToast}
            />
          )}
        </div>
      </main>

      {/* Modals & Drawers */}
      {addModalTab && (
        <AddAccountModal
          initialTab={addModalTab}
          detectedRamPath={vaultStatus.ramDetectedPath}
          onClose={() => setAddModalTab(null)}
          onSuccess={async (msg) => {
            await loadWorkspaceData();
            api.refreshPresenceAndAvatars().then(setAccounts).catch(() => {});
            pushToast("success", "Account Vault Updated", msg);
          }}
        />
      )}

      {inspectingAccount && (
        <AccountInspector
          account={inspectingAccount}
          onClose={() => setInspectingAccount(null)}
          onUpdated={loadWorkspaceData}
          onToast={pushToast}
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
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto glass-panel rounded-2xl px-4 py-3 flex items-start gap-3 border ${
              t.kind === "success"
                ? "border-emerald-400/30"
                : t.kind === "error"
                ? "border-rose-400/35"
                : "border-violet-400/30"
            }`}
          >
            {t.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : t.kind === "error" ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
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
