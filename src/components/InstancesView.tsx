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
} from "lucide-react";
import { api } from "../api";
import type { RunningInstance } from "../types";

interface Props {
  instances: RunningInstance[];
  onRefresh: () => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const InstancesView: React.FC<Props> = ({ instances, onRefresh, onToast }) => {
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Live Roblox Instances
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Native Win32 PEB tracker inspection (no external <code className="text-zinc-300">handle.bin</code>) with one-click window grid tiling.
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
            <div className="text-xs font-semibold text-white">Window Grid Tiling</div>
            <div className="text-[11px] text-zinc-400">
              Instantly arrange all visible Roblox windows across your primary monitor work area.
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
        <div className="glass-panel rounded-3xl py-16 text-center space-y-2">
          <MonitorPlay className="w-9 h-9 text-zinc-700 mx-auto" />
          <div className="text-sm font-medium text-zinc-300">No Active Roblox Clients</div>
          <p className="text-xs text-zinc-500">
            Launch one or more accounts from the Dashboard or Accounts tab to track them live here.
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
                    {inst.rect ? `${inst.rect.width}×${inst.rect.height}` : "Pending"}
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
    </div>
  );
};
