import React, { useState } from "react";
import {
  Users,
  MonitorPlay,
  Play,
  Grid2x2,
  Star,
  Clock,
  Shuffle,
  Download,
  UserPlus,
  RefreshCw,
  ArrowUpRight,
  Layers,
  ShieldCheck,
} from "lucide-react";
import type {
  AccountView,
  FavoriteGame,
  LaunchSquad,
  NavTab,
  RecentGame,
  RunningInstance,
  VaultStatus,
} from "../types";
import { ArrowRightSvg, RobloxTileSvg, RobuxSvg } from "./ObsidianIcons";

interface Props {
  accounts: AccountView[];
  squads: LaunchSquad[];
  selectedIds: string[];
  instances: RunningInstance[];
  favorites: FavoriteGame[];
  recents: RecentGame[];
  vaultStatus: VaultStatus | null;
  placeId: string;
  jobId: string;
  vipLink: string;
  followUser: string;
  onChangePlaceId: (v: string) => void;
  onChangeJobId: (v: string) => void;
  onChangeVipLink: (v: string) => void;
  onChangeFollowUser: (v: string) => void;
  onQuickLaunch: (opts?: { shuffle?: boolean; lowest?: boolean; overridePlace?: number; overrideVip?: string }) => Promise<void>;
  onLaunchSquad: (squad: LaunchSquad) => Promise<void>;
  onTileWindows: () => Promise<void>;
  onOpenAddModal: (tab?: "login" | "cookie" | "ram") => void;
  onNavigate: (tab: NavTab) => void;
  onRefreshAll: () => Promise<void>;
  launching: boolean;
}

export const DashboardView: React.FC<Props> = ({
  accounts,
  squads,
  selectedIds,
  instances,
  favorites,
  recents,
  vaultStatus,
  placeId,
  jobId,
  vipLink,
  followUser,
  onChangePlaceId,
  onChangeJobId,
  onChangeVipLink,
  onChangeFollowUser,
  onQuickLaunch,
  onLaunchSquad,
  onTileWindows,
  onOpenAddModal,
  onNavigate,
  onRefreshAll,
  launching,
}) => {
  const [refreshing, setRefreshing] = useState(false);

  const validCount = accounts.filter((a) => a.valid).length;
  const inGameCount = accounts.filter((a) => a.presence?.presenceType === 2).length;
  const totalRobux = accounts.reduce((sum, a) => sum + (a.robux ?? 0), 0);
  const totalRamMb = instances.reduce((sum, i) => sum + i.memoryMb, 0);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Command Dashboard</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Launch multiple Roblox accounts, monitor live sessions, and manage your encrypted vault.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh Live Data
          </button>
          <button
            onClick={() => onOpenAddModal("login")}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-2"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Account
          </button>
        </div>
      </div>

      {/* Legacy RAM Migration Callout (if vault is empty and RAM exists) */}
      {accounts.length === 0 && vaultStatus?.ramDetectedPath && (
        <div className="glass-panel rounded-2xl p-5 border-violet-400/35 bg-gradient-to-r from-violet-600/15 via-indigo-600/10 to-transparent flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 rounded-xl bg-violet-500/20 text-violet-300 border border-violet-400/25">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">
                Legacy Roblox Account Manager Vault Detected
              </div>
              <div className="text-xs text-zinc-400 mt-0.5 font-mono">
                {vaultStatus.ramDetectedPath}
              </div>
            </div>
          </div>
          <button
            onClick={() => onOpenAddModal("ram")}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            One-Click Import RAM Vault
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Vault Accounts</span>
            <Users className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white font-mono">{accounts.length}</span>
            <span className="text-xs text-emerald-400">{validCount} healthy</span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {selectedIds.length} currently selected for launch
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Running Instances</span>
            <MonitorPlay className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white font-mono">{instances.length}</span>
            <span className="text-xs text-zinc-400">{totalRamMb.toLocaleString()} MB RAM</span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {inGameCount} accounts reporting In-Game presence
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Combined Robux</span>
            <RobuxSvg className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <RobuxSvg className="w-5 h-5 text-amber-300 shrink-0" />
            <span className="text-2xl font-semibold text-white font-mono">
              {totalRobux.toLocaleString()}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            Updated via official Economy API
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Quick Window Grid</span>
            <Grid2x2 className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={onTileWindows}
              disabled={instances.length === 0}
              className="btn-secondary flex-1 rounded-xl py-1.5 text-xs font-medium disabled:opacity-40"
            >
              Auto-Tile {instances.length || ""} Windows
            </button>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            Arranges active Roblox windows neatly
          </div>
        </div>
      </div>

      {/* Quick Launch Console */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Multi-Account Quick Launch</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Target{" "}
              <span className="text-violet-300 font-medium">
                {selectedIds.length > 0
                  ? `${selectedIds.length} selected account(s)`
                  : accounts.length > 0
                  ? `${accounts[0].username} (default)`
                  : "no accounts yet"}
              </span>
            </p>
          </div>
          <button
            onClick={() => onNavigate("accounts")}
            className="text-xs text-violet-300 hover:text-violet-200 inline-flex items-center gap-1"
          >
            Select Accounts <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Place ID</label>
            <input
              value={placeId}
              onChange={(e) => onChangePlaceId(e.target.value)}
              placeholder="e.g. 2753915549"
              className="obsidian-input w-full rounded-xl px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Job ID (Optional)</label>
            <input
              value={jobId}
              onChange={(e) => onChangeJobId(e.target.value)}
              placeholder="Specific server UUID..."
              className="obsidian-input w-full rounded-xl px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">VIP / Share Link</label>
            <input
              value={vipLink}
              onChange={(e) => onChangeVipLink(e.target.value)}
              placeholder="https://www.roblox.com/share?code=..."
              className="obsidian-input w-full rounded-xl px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Or Follow Username</label>
            <input
              value={followUser}
              onChange={(e) => onChangeFollowUser(e.target.value)}
              placeholder="Username or UserID"
              className="obsidian-input w-full rounded-xl px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            onClick={() => onQuickLaunch()}
            disabled={launching || accounts.length === 0}
            className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold flex items-center gap-2 disabled:opacity-45"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {launching ? "Launching..." : "Launch Selected"}
          </button>
          <button
            onClick={() => onQuickLaunch({ shuffle: true, lowest: false })}
            disabled={launching || accounts.length === 0 || !placeId}
            className="btn-secondary rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 disabled:opacity-45"
          >
            <Shuffle className="w-3.5 h-3.5 text-violet-300" />
            Shuffle Join
          </button>
          <button
            onClick={() => onQuickLaunch({ shuffle: true, lowest: true })}
            disabled={launching || accounts.length === 0 || !placeId}
            className="btn-secondary rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 disabled:opacity-45"
          >
            <Shuffle className="w-3.5 h-3.5 text-emerald-300" />
            Join Lowest Server
          </button>
        </div>
      </div>

      {/* 1-Click Launch Squads Strip */}
      <div className="glass-panel rounded-2xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-violet-300" />
            <h3 className="text-sm font-semibold text-white">1-Click Launch Squads</h3>
            {squads.length > 0 && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-200 border border-violet-400/20 font-mono">
                {squads.length}
              </span>
            )}
          </div>
          <button
            onClick={() => onNavigate("squads")}
            className="text-xs text-violet-300 hover:text-violet-200 inline-flex items-center gap-1"
          >
            {squads.length > 0 ? "Manage Squads" : "Create Squad"} <ArrowRightSvg className="w-3.5 h-3.5" />
          </button>
        </div>

        {squads.length === 0 ? (
          <div className="rounded-xl px-4 py-3 bg-white/[0.02] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-zinc-400">
              Save multi-account presets with game target, FPS override, auto-tile, and Watchdog in Launch Squads.
            </span>
            <button
              onClick={() => onNavigate("squads")}
              className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              Open Squad Builder
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {squads.slice(0, 4).map((sq) => (
              <div
                key={sq.id}
                className="glass-card rounded-xl p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-white truncate">{sq.name}</div>
                  <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-2">
                    <span>{sq.accountIds.length} account(s)</span>
                    {sq.placeId && <span className="font-mono text-zinc-500">#{sq.placeId}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {sq.autoTile && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-300 border border-sky-400/20">
                        <Grid2x2 className="w-2.5 h-2.5" /> Tile
                      </span>
                    )}
                    {sq.enableWatchdog && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-400/20">
                        <ShieldCheck className="w-2.5 h-2.5" /> Watchdog
                      </span>
                    )}
                    {sq.overrideFps && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300 font-mono">
                        {sq.overrideFps} FPS
                      </span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => onLaunchSquad(sq)}
                  disabled={launching}
                  className="btn-primary w-full rounded-lg py-1.5 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  <Play className="w-3 h-3 fill-current" />
                  Launch Squad
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Favorites & Recents */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3.5">
            <div className="flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">Favorite Games</h3>
            </div>
            <button
              onClick={() => onNavigate("servers")}
              className="text-xs text-violet-300 hover:text-violet-200 inline-flex items-center gap-1"
            >
              Browse Servers <ArrowRightSvg className="w-3.5 h-3.5" />
            </button>
          </div>
          {favorites.length === 0 ? (
            <div className="text-xs text-zinc-500 py-8 text-center">
              Star any game in the Server Browser to pin it here for one-click launching.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {favorites.slice(0, 6).map((fav) => (
                <button
                  key={fav.placeId}
                  onClick={() => {
                    onChangePlaceId(String(fav.placeId));
                    if (fav.privateServer) onChangeVipLink(fav.privateServer);
                  }}
                  onDoubleClick={() =>
                    onQuickLaunch({
                      overridePlace: fav.placeId,
                      overrideVip: fav.privateServer ?? undefined,
                    })
                  }
                  className="glass-card rounded-xl p-2.5 flex items-center gap-3 text-left"
                >
                  {fav.iconUrl ? (
                    <img
                      src={fav.iconUrl}
                      alt=""
                      className="w-10 h-10 rounded-lg object-cover bg-zinc-900 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-violet-500/15 flex items-center justify-center text-violet-300 shrink-0">
                      <RobloxTileSvg className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-white truncate">{fav.name}</div>
                    <div className="text-[11px] text-zinc-500 font-mono truncate">
                      {fav.placeId} {fav.privateServer ? "• VIP" : ""}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3.5">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">Recently Played</h3>
            </div>
            <span className="text-[11px] text-zinc-500">Double-click to launch</span>
          </div>
          {recents.length === 0 ? (
            <div className="text-xs text-zinc-500 py-8 text-center">
              Games you launch via ObsidianRBX will appear here automatically.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {recents.slice(0, 6).map((rec) => (
                <button
                  key={rec.placeId}
                  onClick={() => onChangePlaceId(String(rec.placeId))}
                  onDoubleClick={() => onQuickLaunch({ overridePlace: rec.placeId })}
                  className="glass-card rounded-xl p-2.5 flex items-center gap-3 text-left"
                >
                  {rec.iconUrl ? (
                    <img
                      src={rec.iconUrl}
                      alt=""
                      className="w-10 h-10 rounded-lg object-cover bg-zinc-900 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-sky-500/15 flex items-center justify-center text-sky-300 shrink-0">
                      <RobloxTileSvg className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-white truncate">{rec.name}</div>
                    <div className="text-[11px] text-zinc-500 font-mono truncate">
                      {rec.placeId}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
