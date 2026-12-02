import React from "react";
import {
  FolderOpen,
  Cpu,
  Keyboard,
  Palette,
  Webhook,
  HardDrive,
} from "lucide-react";
import type {
  RunningInstance,
  SystemTelemetrySnapshot,
  ThemeDescriptor,
} from "../types";

interface Props {
  telemetry: SystemTelemetrySnapshot | null;
  instances: RunningInstance[];
  activeTheme: ThemeDescriptor | null;
  tileHotkey: string;
  apiRunning: boolean;
  onOpenFolder: () => void;
  onNavigateSystem: () => void;
}

export const StatusBar: React.FC<Props> = ({
  telemetry,
  instances,
  activeTheme,
  tileHotkey,
  apiRunning,
  onOpenFolder,
  onNavigateSystem,
}) => {
  const rbxRamMb = instances.reduce((sum, i) => sum + i.memoryMb, 0);

  return (
    <footer className="h-7 shrink-0 bg-[#08080e]/95 border-t border-white/[0.07] px-3.5 flex items-center justify-between text-[11px] text-zinc-400 select-none">
      {/* Left: Native Module + Install Root */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onNavigateSystem}
          className="inline-flex items-center gap-1.5 hover:text-zinc-200 transition shrink-0"
          title="Open System & Logs"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              telemetry?.guardDllLoaded
                ? "bg-emerald-400 shadow-[0_0_6px_#34d399]"
                : "bg-sky-400"
            }`}
          />
          <Cpu className="w-3 h-3 text-zinc-500" />
          <span className="font-mono text-[10.5px]">
            {telemetry?.guardDllLoaded
              ? `obsidian_guard.dll v${telemetry.guardDllVersion}`
              : "Win32 Native Core"}
          </span>
        </button>

        {telemetry && (
          <button
            type="button"
            onClick={onOpenFolder}
            title={`Click to open ${telemetry.installRoot}`}
            className="hidden lg:inline-flex items-center gap-1.5 text-zinc-500 hover:text-zinc-200 transition truncate max-w-md"
          >
            <FolderOpen className="w-3 h-3 shrink-0" />
            <span className="font-mono text-[10.5px] truncate">{telemetry.installRoot}</span>
          </button>
        )}
      </div>

      {/* Right: Telemetry & Quick Pills */}
      <div className="flex items-center gap-3.5 shrink-0">
        {instances.length > 0 && (
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-emerald-300">
            <HardDrive className="w-3 h-3" />
            Roblox {rbxRamMb.toLocaleString()} MB
          </span>
        )}

        <span className="hidden sm:inline-flex items-center gap-1 text-[10.5px]">
          <Keyboard className="w-3 h-3 text-zinc-500" />
          <span className="font-mono text-zinc-300">{tileHotkey}</span>
        </span>

        {activeTheme && (
          <span className="hidden md:inline-flex items-center gap-1 text-[10.5px]">
            <Palette className="w-3 h-3 text-zinc-500" />
            <span>{activeTheme.name}</span>
          </span>
        )}

        <span className="inline-flex items-center gap-1.5 text-[10.5px]">
          <Webhook className={`w-3 h-3 ${apiRunning ? "text-emerald-400" : "text-zinc-600"}`} />
          <span className={apiRunning ? "text-emerald-300" : "text-zinc-500"}>
            API {apiRunning ? "Online" : "Off"}
          </span>
        </span>
      </div>
    </footer>
  );
};
