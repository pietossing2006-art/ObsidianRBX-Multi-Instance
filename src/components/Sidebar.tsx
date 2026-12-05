import React, { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  Layers,
  Globe,
  MonitorPlay,
  Gauge,
  Webhook,
  Terminal,
  Settings,
  Lock,
  ShieldCheck,
  ShieldAlert,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import type { NavTab, SystemProtectionStatus, UpdateCheckResult } from "../types";
import { UpdateOrbitSvg } from "./ObsidianIcons";

interface Props {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  appVersion: string;
  accountCount: number;
  squadCount: number;
  runningCount: number;
  watchdogEnabled: boolean;
  apiRunning: boolean;
  protection: SystemProtectionStatus | null;
  availableUpdate: UpdateCheckResult | null;
  onOpenUpdateModal: () => void;
  onLockVault: () => void;
}

interface NavItemDef {
  id: NavTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const NAV_GROUPS: { id: string; title: string; items: NavItemDef[] }[] = [
  {
    id: "workspace",
    title: "Workspace",
    items: [
      { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
      { id: "accounts", label: "Accounts", icon: Users },
      { id: "squads", label: "Launch Squads", icon: Layers },
    ],
  },
  {
    id: "engine",
    title: "Engine",
    items: [
      { id: "servers", label: "Server Browser", icon: Globe },
      { id: "instances", label: "Live Instances", icon: MonitorPlay },
      { id: "fastflags", label: "FastFlags & FPS", icon: Gauge },
    ],
  },
  {
    id: "system",
    title: "System",
    items: [
      { id: "api", label: "Local REST API", icon: Webhook },
      { id: "system", label: "System & Logs", icon: Terminal },
      { id: "settings", label: "Settings", icon: Settings },
    ],
  },
];

const SIDEBAR_STORAGE_KEY = "obsidianrbx.sidebarCollapsed";

export const Sidebar: React.FC<Props> = React.memo(({
  activeTab,
  onSelectTab,
  accountCount,
  squadCount,
  runningCount,
  watchdogEnabled,
  apiRunning,
  protection,
  availableUpdate,
  onOpenUpdateModal,
  onLockVault,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      // Ignore storage failures in restricted webview contexts
    }
  }, [collapsed]);

  const guards = [
    {
      key: "multi",
      short: "Multi",
      active: Boolean(protection?.multiRobloxActive),
      warn: false,
      title: `Multi-Instance Mutex: ${protection?.multiRobloxActive ? "Active" : "Off"}`,
    },
    {
      key: "lock773",
      short: "773",
      active: Boolean(protection?.cookieLock773Active),
      warn: !protection?.cookieLock773Active,
      title: `Error 773 Cookie Lock: ${protection?.cookieLock773Active ? "Locked" : "Standby"}`,
    },
    {
      key: "watchdog",
      short: "Watch",
      active: watchdogEnabled,
      warn: false,
      title: `Auto-Rejoin Watchdog: ${watchdogEnabled ? "Armed" : "Off"}`,
    },
  ];

  return (
    <aside
      className={`${
        collapsed ? "w-[64px]" : "w-[224px]"
      } shrink-0 h-full flex flex-col border-r border-white/[0.07] surface-chrome select-none transition-[width] duration-150`}
    >
      {/* Collapse Toggle Header */}
      <div
        className={`flex items-center ${
          collapsed ? "justify-center px-2" : "justify-between px-3.5"
        } pt-3 pb-1.5`}
      >
        {!collapsed && (
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Studio
          </span>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          title={collapsed ? "Expand Sidebar" : "Collapse to Mini Rail"}
          aria-label={collapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition"
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav className={`flex-1 ${collapsed ? "px-2" : "px-2.5"} pb-2 overflow-y-auto space-y-3`}>
        {NAV_GROUPS.map((group, groupIdx) => (
          <div key={group.id} className="space-y-0.5">
            {collapsed ? (
              groupIdx > 0 && <div className="h-px bg-white/[0.07] mx-2 my-2" />
            ) : (
              <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500/90">
                {group.title}
              </div>
            )}

            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;

              let badge: React.ReactNode = null;
              let tooltipSuffix = "";
              let miniDot: string | null = null;

              if (item.id === "accounts" && accountCount > 0) {
                tooltipSuffix = ` (${accountCount})`;
                badge = (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-md bg-white/[0.07] text-zinc-300 font-mono">
                    {accountCount}
                  </span>
                );
              } else if (item.id === "squads" && squadCount > 0) {
                tooltipSuffix = ` (${squadCount})`;
                badge = (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-md accent-badge font-mono">
                    {squadCount}
                  </span>
                );
              } else if (item.id === "instances" && runningCount > 0) {
                tooltipSuffix = ` (${runningCount} Live)`;
                miniDot = "bg-emerald-400 shadow-[0_0_6px_#34d399]";
                badge = (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-mono border border-emerald-400/25">
                    {runningCount}
                  </span>
                );
              } else if (item.id === "api" && apiRunning) {
                tooltipSuffix = " (Online)";
                miniDot = "bg-emerald-400 shadow-[0_0_6px_#34d399]";
                badge = (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  title={collapsed ? `${item.label}${tooltipSuffix}` : undefined}
                  className={`relative w-full flex items-center ${
                    collapsed ? "justify-center px-0 py-2.5" : "gap-2.5 px-3 py-2"
                  } rounded-xl text-[13px] font-medium transition-all border ${
                    active
                      ? "accent-nav-active"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border-transparent"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? "text-accent" : "text-zinc-500"}`}
                  />
                  {!collapsed && <span className="flex-1 text-left truncate">{item.label}</span>}
                  {!collapsed && badge}
                  {collapsed && miniDot && (
                    <span
                      className={`w-2 h-2 rounded-full absolute top-1.5 right-1.5 ${miniDot}`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Update Available Callout */}
      {availableUpdate?.updateAvailable && (
        <div className={`${collapsed ? "px-2" : "px-2.5"} mb-2`}>
          <button
            type="button"
            onClick={onOpenUpdateModal}
            title={`Update Available: Install v${availableUpdate.latestVersion}`}
            className={`w-full rounded-xl ${
              collapsed ? "p-2.5 justify-center" : "px-3 py-2 text-left"
            } bg-accent-soft border border-accent hover:brightness-110 flex items-center gap-2.5 transition-all`}
          >
            <UpdateOrbitSvg className="w-4 h-4 text-accent shrink-0" />
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white">Update Available</div>
                <div className="text-[10.5px] text-accent font-mono truncate">
                  Install v{availableUpdate.latestVersion}
                </div>
              </div>
            )}
          </button>
        </div>
      )}

      {/* Compact Win32 Guard Indicators */}
      <div className={`${collapsed ? "px-2" : "px-2.5"} mb-2`}>
        {collapsed ? (
          <div className="rounded-xl py-2 px-1 bg-white/[0.025] border border-white/[0.06] flex flex-col items-center gap-1.5">
            {guards.map((g) => (
              <span
                key={g.key}
                title={g.title}
                className={`inline-flex items-center justify-center w-6 h-6 rounded-lg ${
                  g.active
                    ? "bg-emerald-500/12 text-emerald-300"
                    : g.warn
                    ? "bg-amber-500/10 text-amber-400/85"
                    : "bg-white/[0.03] text-zinc-500"
                }`}
              >
                {g.active ? (
                  <ShieldCheck className="w-3.5 h-3.5" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5" />
                )}
              </span>
            ))}
          </div>
        ) : (
          <div className="rounded-xl px-2.5 py-2 bg-white/[0.025] border border-white/[0.06]">
            <div className="grid grid-cols-3 gap-1">
              {guards.map((g) => (
                <div
                  key={g.key}
                  title={g.title}
                  className={`rounded-lg py-1 px-1.5 flex items-center justify-center gap-1 text-[10px] font-medium border ${
                    g.active
                      ? "bg-emerald-500/10 text-emerald-300 border-emerald-400/20"
                      : g.warn
                      ? "bg-amber-500/8 text-amber-300/85 border-amber-400/15"
                      : "bg-white/[0.02] text-zinc-500 border-white/[0.05]"
                  }`}
                >
                  {g.active ? (
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                  )}
                  <span className="truncate">{g.short}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Vault Lock Button */}
      <div className={`${collapsed ? "px-2" : "px-2.5"} pb-3`}>
        <button
          type="button"
          onClick={onLockVault}
          title="Lock & Zeroize Vault"
          className={`btn-secondary w-full rounded-xl ${
            collapsed ? "py-2.5 px-0" : "py-2 px-3"
          } text-xs font-medium flex items-center justify-center gap-2 text-zinc-300`}
        >
          <Lock className="w-3.5 h-3.5 text-accent shrink-0" />
          {!collapsed && <span>Lock Vault</span>}
        </button>
      </div>
    </aside>
  );
});
