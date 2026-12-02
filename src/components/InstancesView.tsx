import React, { useState } from "react";
import {
  MonitorPlay,
  Grid2x2,
  Save,
  Skull,
  Focus,
  RefreshCw,
  Cpu,
  Columns2,
  Columns3,
  ShieldCheck,
  ShieldOff,
  Pause,
  Play,
  RotateCw,
  Trash2,
  Terminal,
} from "lucide-react";
import { api } from "../api";
import type { RunningInstance, WatchdogStatusSnapshot } from "../types";

interface Props {
  instances: RunningInstance[];
  watchdog: WatchdogStatusSnapshot | null;
  tileHotkey: string;
  onRefresh: () => Promise<void>;
  onWatchdogUpdated: (snap: WatchdogStatusSnapshot) => void;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

function watchdogStatusStyle(status: string) {
  switch (status) {
    case "Connected":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-400/25";
    case "Starting":
    case "Relaunching":
      return "bg-sky-500/15 text-sky-300 border-sky-400/25";
    case "Disconnected":
      return "bg-amber-500/15 text-amber-300 border-amber-400/25";
    case "Crashed":
    case "MaxRetries":
      return "bg-rose-500/15 text-rose-300 border-rose-400/25";
    default:
      return "bg-white/[0.05] text-zinc-400 border-white/10";
  }
}

export const InstancesView: React.FC<Props> = ({
  instances,
  watchdog,
  tileHotkey,
  onRefresh,
  onWatchdogUpdated,
  onToast,
}) => {
  const [busy, setBusy] = useState(false);

  const handleTile = async (cols?: number) => {
    setBusy(true);
    try {
      const moved = await api.tileInstances(cols, 6);
      await onRefresh();
      onToast("success", "Window Grid Applied", `Arranged ${moved} Roblox window(s).`);
    } catch (err) {
      onToast("error", "Tiling failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSavePositions = async () => {
    setBusy(true);
    try {
      const count = await api.saveInstancePositions();
      onToast(
        "success",
        "Window Layouts Saved",
        `Saved window geometry for ${count} matched account(s).`
      );
    } catch (err) {
      onToast("error", "Failed to save layouts", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleKillAll = async () => {
    setBusy(true);
    try {
      const n = await api.killAllInstances();
      await onRefresh();
      onToast("info", "Terminated Instances", `Closed ${n} Roblox process(es).`);
    } catch (err) {
      onToast("error", "Kill all failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePauseToggle = async (accountId: string, paused: boolean) => {
    try {
      const snap = await api.setWatchdogSessionPaused(accountId, paused);
      onWatchdogUpdated(snap);
    } catch (err) {
      onToast("error", "Watchdog action failed", String(err));
    }
  };

  const handleUnwatch = async (accountId: string) => {
    try {
      const snap = await api.unwatchSession(accountId);
      onWatchdogUpdated(snap);
    } catch (err) {
      onToast("error", "Unwatch failed", String(err));
    }
  };

  const handleForceRejoin = async (accountId: string, username: string) => {
    setBusy(true);
    try {
      const res = await api.forceRejoinSession(accountId);
      onWatchdogUpdated(await api.getWatchdogStatus());
      const ok = res[0]?.success;
      onToast(
        ok ? "success" : "error",
        ok ? `Rejoining @${username}` : `Rejoin failed for @${username}`,
        res[0]?.message
      );
    } catch (err) {
      onToast("error", "Force rejoin failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Live Instances & Watchdog
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Native Win32 PEB process tracking, instant window tiling, and automatic crash/disconnect recovery.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onRefresh}
            className="btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Scan Now
          </button>
          <button
            onClick={handleSavePositions}
            disabled={busy || instances.length === 0}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5 text-sky-300" />
            Save Positions
          </button>
          <button
            onClick={handleKillAll}
            disabled={busy || instances.length === 0}
            className="rounded-xl px-3.5 py-2 text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 flex items-center gap-1.5 disabled:opacity-40"
          >
            <Skull className="w-3.5 h-3.5" />
            Kill All ({instances.length})
          </button>
        </div>
      </div>

      {/* Window Tiling Strip */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Grid2x2 className="w-4 h-4 text-violet-300" />
          <div>
            <div className="text-xs font-semibold text-white flex items-center gap-2">
              <span>Window Grid Tiling</span>
              {tileHotkey && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-200 border border-violet-400/25">
                  Global Hotkey: {tileHotkey}
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-400">
              Arrange all visible Roblox windows neatly across your primary monitor work area.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleTile(undefined)}
            disabled={busy || instances.length === 0}
            className="btn-primary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            Auto Grid
          </button>
          <button
            onClick={() => handleTile(2)}
            disabled={busy || instances.length === 0}
            className="btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 disabled:opacity-40"
          >
            <Columns2 className="w-3.5 h-3.5" />2 Columns
          </button>
          <button
            onClick={() => handleTile(3)}
            disabled={busy || instances.length === 0}
            className="btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 disabled:opacity-40"
          >
            <Columns3 className="w-3.5 h-3.5" />3 Columns
          </button>
        </div>
      </div>

      {/* Running Process Cards */}
      {instances.length === 0 ? (
        <div className="glass-panel rounded-3xl py-12 text-center space-y-2">
          <MonitorPlay className="w-8 h-8 text-zinc-700 mx-auto" />
          <div className="text-sm font-medium text-zinc-300">No Active Roblox Clients</div>
          <p className="text-xs text-zinc-500">
            Launch accounts from Dashboard, Accounts, or Launch Squads to track them live here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {instances.map((inst) => (
            <div key={inst.pid} className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-white">
                    {inst.username ? `@${inst.username}` : "Unmatched Roblox Client"}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate max-w-[240px]">
                    {inst.windowTitle || "Roblox"}
                  </div>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/20 font-mono">
                  PID {inst.pid}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-xl bg-black/30 px-3 py-2 border border-white/[0.05]">
                  <div className="text-zinc-500 flex items-center gap-1">
                    <Cpu className="w-3 h-3" /> Working Set
                  </div>
                  <div className="font-mono text-zinc-200 mt-0.5">{inst.memoryMb} MB</div>
                </div>
                <div className="rounded-xl bg-black/30 px-3 py-2 border border-white/[0.05]">
                  <div className="text-zinc-500">Window Rect</div>
                  <div className="font-mono text-zinc-200 mt-0.5">
                    {inst.rect ? `${inst.rect.width}x${inst.rect.height}` : "Pending"}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() =>
                    api
                      .focusInstanceWindow(inst.hwnd)
                      .catch((e) => onToast("error", "Focus failed", String(e)))
                  }
                  disabled={!inst.hwnd}
                  className="btn-secondary flex-1 rounded-xl py-1.5 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <Focus className="w-3.5 h-3.5 text-violet-300" />
                  Focus Window
                </button>
                <button
                  onClick={async () => {
                    await api.killInstanceProcess(inst.pid);
                    await onRefresh();
                    onToast("info", `Closed PID ${inst.pid}`);
                  }}
                  className="rounded-xl px-3 py-1.5 text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 flex items-center gap-1"
                >
                  <Skull className="w-3.5 h-3.5" />
                  Kill
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Native Crash & Disconnect Auto-Rejoin Watchdog */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {watchdog?.enabled ? (
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            ) : (
              <ShieldOff className="w-5 h-5 text-zinc-500" />
            )}
            <div>
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <span>Crash & Disconnect Auto-Rejoin Watchdog</span>
                <span
                  className={`text-[10.5px] px-2 py-0.5 rounded-full border ${
                    watchdog?.enabled
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/25"
                      : "bg-white/[0.05] text-zinc-400 border-white/10"
                  }`}
                >
                  {watchdog?.enabled ? "Armed" : "Disabled in Settings"}
                </span>
              </div>
              <div className="text-xs text-zinc-400">
                Tails <code>%LocalAppData%\Roblox\logs</code> natively to detect disconnects, kicks, and unexpected crashes.
              </div>
            </div>
          </div>

          {watchdog && watchdog.sessions.length > 0 && (
            <button
              onClick={async () => {
                const snap = await api.clearWatchdogSessions();
                onWatchdogUpdated(snap);
              }}
              className="btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5 text-zinc-400" />
              Clear Watched ({watchdog.sessions.length})
            </button>
          )}
        </div>

        {/* Watched Sessions Table */}
        {!watchdog || watchdog.sessions.length === 0 ? (
          <div className="rounded-xl bg-black/30 border border-white/[0.05] py-6 text-center text-xs text-zinc-500">
            No accounts are currently watched. Launch any account while Watchdog is armed to auto-monitor it.
          </div>
        ) : (
          <div className="rounded-xl overflow-hidden border border-white/[0.07]">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.03] border-b border-white/[0.06] text-zinc-400 uppercase text-[10.5px]">
                <tr>
                  <th className="py-2.5 px-3.5">Account</th>
                  <th className="py-2.5 px-3">State</th>
                  <th className="py-2.5 px-3">Retries</th>
                  <th className="py-2.5 px-3">Last Event / Log</th>
                  <th className="py-2.5 px-3.5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {watchdog.sessions.map((s) => (
                  <tr key={s.accountId} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-3.5 font-medium text-white">
                      @{s.username}
                      {s.pid && (
                        <span className="ml-1.5 text-[10px] font-mono text-zinc-500">
                          PID {s.pid}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${watchdogStatusStyle(
                          s.status
                        )}`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-zinc-300">
                      {s.retriesUsed}/{s.maxRetries === 0 ? "inf" : s.maxRetries}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-400 max-w-[260px] truncate">
                      {s.lastEvent}
                    </td>
                    <td className="py-2.5 px-3.5 text-right space-x-1">
                      <button
                        onClick={() => handlePauseToggle(s.accountId, !s.paused)}
                        className="btn-secondary rounded-lg px-2 py-1 text-[11px] inline-flex items-center gap-1"
                        title={s.paused ? "Resume watching" : "Pause watching"}
                      >
                        {s.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                        {s.paused ? "Resume" : "Pause"}
                      </button>
                      <button
                        onClick={() => handleForceRejoin(s.accountId, s.username)}
                        disabled={busy}
                        className="btn-secondary rounded-lg px-2 py-1 text-[11px] inline-flex items-center gap-1"
                        title="Force Rejoin now"
                      >
                        <RotateCw className="w-3 h-3 text-violet-300" />
                        Rejoin
                      </button>
                      <button
                        onClick={() => handleUnwatch(s.accountId)}
                        className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 align-middle"
                        title="Stop watching"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Watchdog Event Feed */}
        {watchdog && watchdog.logs.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" />
              Watchdog Activity Log
            </div>
            <div className="rounded-xl bg-black/50 border border-white/[0.06] p-3 max-h-36 overflow-y-auto font-mono text-[11px] space-y-1">
              {watchdog.logs.slice(0, 25).map((entry, idx) => (
                <div key={idx} className="flex gap-2">
                  <span className="text-zinc-600 shrink-0">{entry.timestamp}</span>
                  <span className="text-violet-300 shrink-0">[{entry.username}]</span>
                  <span
                    className={
                      entry.level === "error"
                        ? "text-rose-300"
                        : entry.level === "warn"
                        ? "text-amber-300"
                        : entry.level === "success"
                        ? "text-emerald-300"
                        : "text-zinc-300"
                    }
                  >
                    {entry.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
