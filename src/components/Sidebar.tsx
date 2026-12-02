import React from "react";
import {
  LayoutDashboard,
  Users,
  Layers,
  Globe,
  MonitorPlay,
  Gauge,
  Webhook,
  Settings,
  Lock,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";
import type { NavTab, SystemProtectionStatus, UpdateCheckResult } from "../types";
import { ObsidianLogoSvg, UpdateOrbitSvg } from "./ObsidianIcons";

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

const NAV_ITEMS: { id: NavTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "accounts", label: "Accounts", icon: Users },
  { id: "squads", label: "Launch Squads", icon: Layers },
  { id: "servers", label: "Server Browser", icon: Globe },
  { id: "instances", label: "Live Instances", icon: MonitorPlay },
  { id: "fastflags", label: "FastFlags & FPS", icon: Gauge },
  { id: "api", label: "Local REST API", icon: Webhook },
  { id: "settings", label: "Settings", icon: Settings },
];

export const Sidebar: React.FC<Props> = ({
  activeTab,
  onSelectTab,
  appVersion,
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
  return (
    <aside className="w-64 shrink-0 h-screen flex flex-col border-r border-white/[0.07] bg-[#0b0b11]/90 backdrop-blur-xl select-none">
      {/* Brand Header */}
      <div className="px-5 pt-5 pb-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#12111d] border border-violet-400/25 flex items-center justify-center shadow-lg shadow-violet-950/70 p-1.5">
          <ObsidianLogoSvg className="w-full h-full" />
        </div>
        <div>
          <div className="font-semibold tracking-tight text-white text-[15px] leading-tight">
            ObsidianRBX
          </div>
          <div className="text-[11px] text-zinc-500 font-medium">
            v{appVersion} Native Suite
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          let badge: React.ReactNode = null;
          if (item.id === "accounts" && accountCount > 0) {
            badge = (
              <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-white/[0.07] text-zinc-300 font-mono">
                {accountCount}
              </span>
            );
          } else if (item.id === "squads" && squadCount > 0) {
            badge = (
              <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-violet-500/20 text-violet-300 font-mono border border-violet-400/20">
                {squadCount}
              </span>
            );
          } else if (item.id === "instances" && runningCount > 0) {
            badge = (
              <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-mono border border-emerald-400/20">
                {runningCount}
              </span>
            );
          } else if (item.id === "api" && apiRunning) {
            badge = <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />;
          }

          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium transition-all ${
                active
                  ? "bg-gradient-to-r from-violet-600/25 via-indigo-600/15 to-transparent text-white border border-violet-400/30 shadow-inner"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? "text-violet-300" : "text-zinc-500"}`} />
              <span className="flex-1 text-left">{item.label}</span>
              {badge}
            </button>
          );
        })}
      </nav>

      {/* Update Available Callout */}
      {availableUpdate?.updateAvailable && (
        <div className="px-3 mb-2.5">
          <button
            onClick={onOpenUpdateModal}
            className="w-full rounded-2xl px-3.5 py-2.5 bg-gradient-to-r from-violet-600/25 to-sky-500/20 border border-violet-400/35 hover:border-violet-300/60 text-left flex items-center gap-2.5 transition-all"
          >
            <UpdateOrbitSvg className="w-4 h-4 text-sky-300 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">Update Available</div>
              <div className="text-[10.5px] text-violet-200 font-mono truncate">
                Install v{availableUpdate.latestVersion}
              </div>
            </div>
          </button>
        </div>
      )}

      {/* Live Win32 Protection Pills */}
      <div className="px-3.5 py-3 mx-3 mb-3 rounded-2xl bg-white/[0.025] border border-white/[0.06] space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Win32 Guards
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-400">Multi-Instance</span>
          {protection?.multiRobloxActive ? (
            <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" /> Active
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-zinc-500">
              <ShieldAlert className="w-3.5 h-3.5" /> Off
            </span>
          )}
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-400">Error 773 Lock</span>
          {protection?.cookieLock773Active ? (
            <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" /> Locked
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-400/80">
              <ShieldAlert className="w-3.5 h-3.5" /> Standby
            </span>
          )}
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-400">Watchdog</span>
          {watchdogEnabled ? (
            <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" /> Armed
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-zinc-500">
              <ShieldAlert className="w-3.5 h-3.5" /> Off
            </span>
          )}
        </div>
      </div>

      {/* Vault Lock Button */}
      <div className="px-3 pb-4">
        <button
          onClick={onLockVault}
          className="btn-secondary w-full rounded-xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-2 text-zinc-300"
        >
          <Lock className="w-3.5 h-3.5 text-violet-300" />
          Lock & Zeroize Vault
        </button>
      </div>
    </aside>
  );
};
