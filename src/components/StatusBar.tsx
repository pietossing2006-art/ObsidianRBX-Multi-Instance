import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { CheckSvg } from "./ObsidianIcons";

interface Props {
  telemetry: SystemTelemetrySnapshot | null;
  instances: RunningInstance[];
  activeTheme: ThemeDescriptor | null;
  themes: ThemeDescriptor[];
  tileHotkey: string;
  apiRunning: boolean;
  onSelectTheme: (themeId: string) => Promise<void>;
  onTileWindows: () => Promise<void>;
  onOpenFolder: () => void;
  onNavigateSystem: () => void;
  onNavigateApi: () => void;
}

export const StatusBar: React.FC<Props> = React.memo(({
  telemetry,
  instances,
  activeTheme,
  themes,
  tileHotkey,
  apiRunning,
  onSelectTheme,
  onTileWindows,
  onOpenFolder,
  onNavigateSystem,
  onNavigateApi,
}) => {
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);

  const rbxRamMb = useMemo(
    () => instances.reduce((sum, i) => sum + i.memoryMb, 0),
    [instances]
  );

  useEffect(() => {
    if (!themeMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setThemeMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [themeMenuOpen]);

  return (
    <footer className="h-7 shrink-0 surface-chrome border-t border-white/[0.07] px-3.5 flex items-center justify-between text-[11px] text-zinc-400 select-none relative z-30">
      {/* Left: Native Module + Install Root */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onNavigateSystem}
          className="inline-flex items-center gap-1.5 hover:text-zinc-100 transition shrink-0"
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
            title={`Open ${telemetry.installRoot} in Explorer`}
            className="hidden lg:inline-flex items-center gap-1.5 text-zinc-500 hover:text-zinc-200 transition truncate max-w-md"
          >
            <FolderOpen className="w-3 h-3 shrink-0" />
            <span className="font-mono text-[10.5px] truncate">{telemetry.installRoot}</span>
          </button>
        )}
      </div>

      {/* Right: Interactive Telemetry & Quick Studio Actions */}
      <div className="flex items-center gap-2 shrink-0">
        {instances.length > 0 && (
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-emerald-300 px-1.5">
            <HardDrive className="w-3 h-3" />
            Roblox {rbxRamMb.toLocaleString()} MB
          </span>
        )}

        <button
          type="button"
          onClick={() => {
            onTileWindows().catch(() => {});
          }}
          title={`Click to Auto-Tile active Roblox windows (${tileHotkey})`}
          className="hidden sm:inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded hover:bg-white/[0.06] hover:text-zinc-100 transition"
        >
          <Keyboard className="w-3 h-3 text-zinc-500" />
          <span className="font-mono text-zinc-300">{tileHotkey}</span>
        </button>

        {/* Interactive 1-Click Theme Switcher Popover */}
        {themes.length > 0 && (
          <div ref={themeMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setThemeMenuOpen((prev) => !prev)}
              title="Switch Studio Theme"
              className={`inline-flex items-center gap-1.5 text-[10.5px] px-2 py-0.5 rounded transition ${
                themeMenuOpen
                  ? "bg-accent-soft text-accent"
                  : "hover:bg-white/[0.06] hover:text-zinc-100"
              }`}
            >
              <span
                className="w-2 h-2 rounded-full border border-white/30 shrink-0"
                style={{ backgroundColor: activeTheme?.accentPrimary ?? "var(--accent-primary)" }}
              />
              <Palette className="w-3 h-3 text-zinc-500" />
              <span>{activeTheme?.name ?? "Theme"}</span>
            </button>

            {themeMenuOpen && (
              <div className="absolute right-0 bottom-8 w-64 glass-panel rounded-2xl p-2 border border-white/12 shadow-2xl z-50 space-y-1">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Studio Themes
                </div>
                {themes.map((th) => {
                  const selected = activeTheme?.id === th.id;
                  return (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => {
                        setThemeMenuOpen(false);
                        onSelectTheme(th.id).catch(() => {});
                      }}
                      className={`w-full rounded-xl px-2.5 py-2 text-left flex items-center gap-2.5 border transition ${
                        selected
                          ? "bg-accent-soft border-accent text-white"
                          : "border-transparent hover:bg-white/[0.05] text-zinc-300"
                      }`}
                    >
                      <div className="flex items-center -space-x-1 shrink-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/30"
                          style={{ backgroundColor: th.accentPrimary }}
                        />
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/30"
                          style={{ backgroundColor: th.accentSecondary }}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] font-medium text-white truncate">
                          {th.name}
                        </div>
                        <div className="text-[10px] text-zinc-400 truncate">
                          {th.description}
                        </div>
                      </div>
                      {selected && <CheckSvg className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onNavigateApi}
          title="Open Local REST API settings"
          className="inline-flex items-center gap-1.5 text-[10.5px] px-1.5 py-0.5 rounded hover:bg-white/[0.06] transition"
        >
          <Webhook className={`w-3 h-3 ${apiRunning ? "text-emerald-400" : "text-zinc-500"}`} />
          <span className={apiRunning ? "text-emerald-300" : "text-zinc-400 hover:text-zinc-200"}>
            API {apiRunning ? "Online" : "Off"}
          </span>
        </button>
      </div>
    </footer>
  );
});
