import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  LayoutDashboard,
  Users,
  Layers,
  Globe,
  MonitorPlay,
  Gauge,
  Webhook,
  Terminal,
  Settings,
  Grid2x2,
  FolderOpen,
  Palette,
  Lock,
  Play,
  RefreshCw,
  FileDown,
} from "lucide-react";
import type { AccountView, LaunchSquad, NavTab, ThemeDescriptor } from "../types";

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  detail: string;
  icon: React.ReactNode;
  run: () => void;
}

interface Props {
  accounts: AccountView[];
  squads: LaunchSquad[];
  themes: ThemeDescriptor[];
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onLaunchSquad: (sq: LaunchSquad) => void;
  onOpenBrowser: (acc: AccountView) => void;
  onInspectAccount: (acc: AccountView) => void;
  onTileWindows: () => void;
  onOpenProgramFolder: () => void;
  onExportDiagnostics: () => void;
  onCheckUpdates: () => void;
  onSelectTheme: (themeId: string) => void;
  onLockVault: () => void;
}

export const CommandPalette: React.FC<Props> = ({
  accounts,
  squads,
  themes,
  onClose,
  onNavigate,
  onLaunchSquad,
  onOpenBrowser,
  onInspectAccount,
  onTileWindows,
  onOpenProgramFolder,
  onExportDiagnostics,
  onCheckUpdates,
  onSelectTheme,
  onLockVault,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      // Navigation
      {
        id: "nav-dashboard",
        group: "Navigation",
        label: "Go to Command Dashboard",
        detail: "Overview, quick launch & squads",
        icon: <LayoutDashboard className="w-4 h-4 text-violet-300" />,
        run: () => onNavigate("dashboard"),
      },
      {
        id: "nav-accounts",
        group: "Navigation",
        label: "Go to Accounts Vault",
        detail: `${accounts.length} encrypted account(s)`,
        icon: <Users className="w-4 h-4 text-violet-300" />,
        run: () => onNavigate("accounts"),
      },
      {
        id: "nav-squads",
        group: "Navigation",
        label: "Go to Launch Squads",
        detail: `${squads.length} saved preset(s)`,
        icon: <Layers className="w-4 h-4 text-violet-300" />,
        run: () => onNavigate("squads"),
      },
      {
        id: "nav-servers",
        group: "Navigation",
        label: "Go to Server Browser",
        detail: "Find low-ping servers & VIPs",
        icon: <Globe className="w-4 h-4 text-sky-300" />,
        run: () => onNavigate("servers"),
      },
      {
        id: "nav-instances",
        group: "Navigation",
        label: "Go to Live Instances & Watchdog",
        detail: "Window grid & Auto-Rejoin monitor",
        icon: <MonitorPlay className="w-4 h-4 text-emerald-300" />,
        run: () => onNavigate("instances"),
      },
      {
        id: "nav-fastflags",
        group: "Navigation",
        label: "Go to FastFlags & FPS",
        detail: "ClientAppSettings.json tuning",
        icon: <Gauge className="w-4 h-4 text-amber-300" />,
        run: () => onNavigate("fastflags"),
      },
      {
        id: "nav-api",
        group: "Navigation",
        label: "Go to Local REST API",
        detail: "127.0.0.1 authenticated automation",
        icon: <Webhook className="w-4 h-4 text-sky-300" />,
        run: () => onNavigate("api"),
      },
      {
        id: "nav-system",
        group: "Navigation",
        label: "Go to System & Logs",
        detail: "Guard DLL, CLI, integrity & logs",
        icon: <Terminal className="w-4 h-4 text-emerald-300" />,
        run: () => onNavigate("system"),
      },
      {
        id: "nav-settings",
        group: "Navigation",
        label: "Go to Settings & Security",
        detail: "Themes, tray, hotkey & vault",
        icon: <Settings className="w-4 h-4 text-zinc-300" />,
        run: () => onNavigate("settings"),
      },
      // Actions
      {
        id: "act-tile",
        group: "Quick Actions",
        label: "Auto-Tile All Roblox Windows",
        detail: "Arrange active windows into a clean screen grid",
        icon: <Grid2x2 className="w-4 h-4 text-sky-300" />,
        run: onTileWindows,
      },
      {
        id: "act-folder",
        group: "Quick Actions",
        label: "Open ObsidianRBX Program Folder",
        detail: "Launch Windows Explorer at install directory",
        icon: <FolderOpen className="w-4 h-4 text-amber-300" />,
        run: onOpenProgramFolder,
      },
      {
        id: "act-diag",
        group: "Quick Actions",
        label: "Export System Diagnostics Bundle",
        detail: "Save sanitized telemetry & logs to diagnostics/",
        icon: <FileDown className="w-4 h-4 text-emerald-300" />,
        run: onExportDiagnostics,
      },
      {
        id: "act-update",
        group: "Quick Actions",
        label: "Check GitHub for Updates",
        detail: "Verify latest ObsidianRBX-Setup.exe release",
        icon: <RefreshCw className="w-4 h-4 text-sky-300" />,
        run: onCheckUpdates,
      },
      {
        id: "act-lock",
        group: "Quick Actions",
        label: "Lock & Zeroize Vault",
        detail: "Wipe decrypted cookies from memory immediately",
        icon: <Lock className="w-4 h-4 text-rose-300" />,
        run: onLockVault,
      },
    ];

    // Squads
    for (const sq of squads) {
      list.push({
        id: `squad-${sq.id}`,
        group: "Launch Squads",
        label: `Launch Squad: ${sq.name}`,
        detail: `${sq.accountIds.length} account(s)${sq.placeId ? ` • Place #${sq.placeId}` : ""}`,
        icon: <Play className="w-4 h-4 text-emerald-300 fill-current" />,
        run: () => onLaunchSquad(sq),
      });
    }

    // Accounts
    for (const acc of accounts) {
      const display = acc.alias || acc.username;
      list.push({
        id: `acc-web-${acc.id}`,
        group: "Accounts",
        label: `Open Browser: ${display}`,
        detail: `@${acc.username} • Isolated WebView2 session`,
        icon: <Globe className="w-4 h-4 text-sky-300" />,
        run: () => onOpenBrowser(acc),
      });
      list.push({
        id: `acc-insp-${acc.id}`,
        group: "Accounts",
        label: `Inspect Account: ${display}`,
        detail: `@${acc.username} • Group: ${acc.group || "Default"}`,
        icon: <Users className="w-4 h-4 text-violet-300" />,
        run: () => {
          onNavigate("accounts");
          onInspectAccount(acc);
        },
      });
    }

    // Themes
    for (const th of themes) {
      list.push({
        id: `theme-${th.id}`,
        group: "Themes",
        label: `Switch Theme: ${th.name}`,
        detail: th.description,
        icon: <Palette className="w-4 h-4" style={{ color: th.accentPrimary }} />,
        run: () => onSelectTheme(th.id),
      });
    }

    return list;
  }, [
    accounts,
    squads,
    themes,
    onNavigate,
    onLaunchSquad,
    onOpenBrowser,
    onInspectAccount,
    onTileWindows,
    onOpenProgramFolder,
    onExportDiagnostics,
    onCheckUpdates,
    onSelectTheme,
    onLockVault,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.detail.toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q)
      )
      .slice(0, 18);
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) =>
        filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === "Enter" && filtered[activeIdx]) {
      e.preventDefault();
      filtered[activeIdx].run();
      onClose();
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="glass-panel rounded-2xl w-full max-w-2xl overflow-hidden border border-white/15 shadow-2xl"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command, account name, launch squad, or theme..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-[52vh] overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              No matching commands or accounts found.
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
                className={`w-full px-4 py-2.5 flex items-center gap-3 text-left transition ${
                  idx === activeIdx ? "bg-white/[0.08] text-white" : "text-zinc-300"
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-white/[0.04] border border-white/[0.07] flex items-center justify-center shrink-0">
                  {item.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                  <div className="text-[11px] text-zinc-400 truncate">{item.detail}</div>
                </div>
                <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/[0.04] text-zinc-500 shrink-0">
                  {item.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
