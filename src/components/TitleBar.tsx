import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Minus,
  Square,
  Copy,
  X,
  Search,
  Cpu,
  MonitorPlay,
  ShieldCheck,
} from "lucide-react";
import type { SystemTelemetrySnapshot } from "../types";
import { ObsidianLogoSvg } from "./ObsidianIcons";

interface Props {
  appVersion: string;
  unlocked: boolean;
  runningCount: number;
  watchdogEnabled: boolean;
  telemetry: SystemTelemetrySnapshot | null;
  onOpenCommandPalette?: () => void;
}

export const TitleBar: React.FC<Props> = React.memo(({
  appVersion,
  unlocked,
  runningCount,
  watchdogEnabled,
  telemetry,
  onOpenCommandPalette,
}) => {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let resizeTimer: number | null = null;
    const syncMax = () => {
      win
        .isMaximized()
        .then((next) => setMaximized((prev) => (prev === next ? prev : next)))
        .catch(() => {});
    };
    syncMax();
    const unlisten = win.onResized(() => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(syncMax, 120);
    });
    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const handleMinimize = () => {
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMax = async () => {
    const win = getCurrentWindow();
    await win.toggleMaximize().catch(() => {});
    win.isMaximized().then(setMaximized).catch(() => {});
  };

  const handleClose = () => {
    getCurrentWindow().close().catch(() => {});
  };

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={handleToggleMax}
      className="h-11 shrink-0 surface-chrome border-b border-white/[0.08] flex items-center justify-between px-3 select-none z-40"
    >
      {/* Left Brand & Edition */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-[220px]">
        <div className="w-6 h-6 rounded-lg bg-accent-soft border border-accent flex items-center justify-center p-1 shadow-sm">
          <ObsidianLogoSvg className="w-full h-full" />
        </div>
        <span data-tauri-drag-region className="text-xs font-semibold tracking-tight text-white">
          ObsidianRBX
        </span>
        <span
          data-tauri-drag-region
          className="text-[10px] font-mono px-1.5 py-0.5 rounded-md accent-badge"
        >
          STUDIO v{appVersion}
        </span>
      </div>

      {/* Center Command Palette Trigger */}
      {unlocked && onOpenCommandPalette ? (
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="group hidden md:flex items-center justify-between gap-4 w-full max-w-md h-7 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.08] hover:border-accent text-xs text-zinc-400 hover:text-zinc-100 transition"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 text-zinc-500 group-hover:text-accent shrink-0 transition-colors" />
            <span className="truncate">Search accounts, launch squads, or commands...</span>
          </span>
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/50 border border-white/10 text-zinc-400 shrink-0">
            Ctrl+K
          </kbd>
        </button>
      ) : (
        <div data-tauri-drag-region className="flex-1" />
      )}

      {/* Right Live Telemetry + Native Window Controls */}
      <div className="flex items-center gap-2 min-w-[220px] justify-end">
        {unlocked && (
          <div className="hidden xl:flex items-center gap-1.5 mr-1">
            {telemetry && telemetry.systemRamTotalMb > 0 && (
              <span
                title={`Host RAM: ${Math.round(
                  (telemetry.systemRamTotalMb - telemetry.systemRamAvailMb) / 1024
                )} / ${Math.round(telemetry.systemRamTotalMb / 1024)} GB (${telemetry.cpuCores} Threads)`}
                className="inline-flex items-center gap-1 text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-zinc-300"
              >
                <Cpu className="w-3 h-3 text-sky-400" />
                RAM {telemetry.systemRamUsedPct}%
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 text-[10.5px] font-mono px-2 py-0.5 rounded-md border ${
                runningCount > 0
                  ? "bg-emerald-500/12 border-emerald-400/25 text-emerald-300"
                  : "bg-white/[0.04] border-white/[0.07] text-zinc-400"
              }`}
            >
              <MonitorPlay
                className={`w-3 h-3 ${runningCount > 0 ? "text-emerald-400" : "text-zinc-500"}`}
              />
              {runningCount} Live
            </span>
            {watchdogEnabled && (
              <span
                title="Auto-Rejoin Watchdog Armed"
                className="inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-md accent-badge"
              >
                <ShieldCheck className="w-3 h-3" />
                Guard
              </span>
            )}
          </div>
        )}

        <div className="flex items-center -mr-1">
          <button
            type="button"
            onClick={handleMinimize}
            title="Minimize"
            className="w-9 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToggleMax}
            title={maximized ? "Restore" : "Maximize"}
            className="w-9 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition"
          >
            {maximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="Close (Minimizes to Tray if enabled)"
            className="w-9 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-500/80 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
});
