import React, { useCallback, useMemo, useState } from "react";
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
  ShieldOff,
  Crosshair,
  Power,
  Maximize2,
  Server,
  Gauge,
  X,
} from "lucide-react";
import type {
  AccountView,
  FavoriteGame,
  LaunchSquad,
  NavTab,
  RecentGame,
  RunningInstance,
  VaultStatus,
  WatchedSessionView,
  WatchdogStatusSnapshot,
} from "../types";
import { ArrowRightSvg, RobloxTileSvg, RobuxSvg } from "./ObsidianIcons";

interface Props {
  accounts: AccountView[];
  squads: LaunchSquad[];
  selectedIds: string[];
  instances: RunningInstance[];
  watchdog: WatchdogStatusSnapshot | null;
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
  onQuickLaunch: (opts?: {
    shuffle?: boolean;
    lowest?: boolean;
    overridePlace?: number;
    overrideVip?: string;
  }) => Promise<void>;
  onLaunchSquad: (squad: LaunchSquad) => Promise<void>;
  onTileWindows: () => Promise<void>;
  onFocusInstance: (hwnd: number) => Promise<void>;
  onKillInstance: (pid: number) => Promise<void>;
  onOpenAddModal: (tab?: "login" | "cookie" | "ram") => void;
  onNavigate: (tab: NavTab) => void;
  onRefreshAll: () => Promise<void>;
  launching: boolean;
}

function extractPlaceId(input: string): string {
  const match = input.match(/roblox\.com\/games\/(\d+)/i);
  if (match) return match[1];
  return input;
}

function watchdogStatusPill(session: WatchedSessionView | undefined) {
  if (!session) return null;
  if (session.paused) {
    return { label: "Paused", cls: "bg-white/[0.06] text-zinc-400 border-white/10" };
  }
  const s = session.status.toLowerCase();
  if (s === "connected") {
    return { label: "Watched", cls: "bg-emerald-500/12 text-emerald-300 border-emerald-400/25" };
  }
  if (s === "starting") {
    return { label: "Starting", cls: "bg-sky-500/12 text-sky-300 border-sky-400/25" };
  }
  if (s === "relaunching" || s === "disconnected" || s === "crashed") {
    return { label: session.status, cls: "bg-amber-500/15 text-amber-300 border-amber-400/30" };
  }
  return { label: session.status, cls: "bg-white/[0.06] text-zinc-300 border-white/10" };
}

interface MiniInstanceRowProps {
  inst: RunningInstance;
  account: AccountView | undefined;
  session: WatchedSessionView | undefined;
  busy: boolean;
  onFocus: (hwnd: number) => void;
  onKill: (pid: number) => void;
}

const MiniInstanceRow = React.memo<MiniInstanceRowProps>(
  ({ inst, account, session, busy, onFocus, onKill }) => {
    const wdPill = watchdogStatusPill(session);
    const displayLabel = account?.alias || inst.username || account?.username || "Roblox Client";

    return (
      <div className="rounded-xl px-3 py-2 bg-white/[0.03] hover:bg-white/[0.055] border border-white/[0.07] flex items-center justify-between gap-2.5 transition-colors">
        <div className="flex items-center gap-2.5 min-w-0">
          {account?.avatarUrl ? (
            <img
              src={account.avatarUrl}
              alt={displayLabel}
              loading="lazy"
              decoding="async"
              className="w-8 h-8 rounded-lg object-cover bg-zinc-900 border border-white/10 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-accent-soft border border-accent flex items-center justify-center text-[10px] font-bold text-accent shrink-0">
              {displayLabel.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              <span className="text-xs font-medium text-white truncate">{displayLabel}</span>
              {wdPill && (
                <span
                  className={`text-[9.5px] px-1.5 py-0.5 rounded border shrink-0 ${wdPill.cls}`}
                >
                  {wdPill.label}
                </span>
              )}
            </div>
            <div className="text-[10.5px] text-zinc-500 font-mono truncate mt-0.5">
              PID {inst.pid} | {inst.memoryMb.toLocaleString()} MB
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={busy || !inst.hwnd}
            onClick={() => onFocus(inst.hwnd)}
            className="btn-secondary rounded-lg p-1.5 text-zinc-300 hover:text-white disabled:opacity-40"
            title="Focus Roblox window"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onKill(inst.pid)}
            className="rounded-lg p-1.5 bg-rose-500/12 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 transition-colors disabled:opacity-40"
            title="Terminate process"
          >
            <Power className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }
);

interface SquadBentoTileProps {
  sq: LaunchSquad;
  accountMap: Map<string, AccountView>;
  launching: boolean;
  onLaunch: (sq: LaunchSquad) => Promise<void>;
}

const SquadBentoTile = React.memo<SquadBentoTileProps>(
  ({ sq, accountMap, launching, onLaunch }) => {
    const members = useMemo(
      () =>
        sq.accountIds
          .map((id) => accountMap.get(id))
          .filter((a): a is AccountView => Boolean(a)),
      [sq.accountIds, accountMap]
    );

    return (
      <div className="glass-card rounded-xl p-3.5 flex flex-col justify-between gap-3">
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{sq.name}</div>
              <div className="text-[10.5px] text-zinc-400 font-mono truncate mt-0.5">
                {sq.vipLink
                  ? "VIP Server"
                  : sq.followUsername
                  ? `Follow @${sq.followUsername}`
                  : sq.placeId
                  ? `Place #${sq.placeId}`
                  : "Custom Target"}
              </div>
            </div>
            <span className="accent-badge px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0">
              {sq.accountIds.length} acc
            </span>
          </div>

          {/* Mini Overlapping Member Avatars */}
          {members.length > 0 && (
            <div className="flex items-center -space-x-1.5">
              {members.slice(0, 5).map((m) =>
                m.avatarUrl ? (
                  <img
                    key={m.id}
                    src={m.avatarUrl}
                    alt={m.username}
                    title={m.alias || m.username}
                    loading="lazy"
                    decoding="async"
                    className="w-6 h-6 rounded-lg object-cover border-2 border-[#13131d] bg-zinc-900"
                  />
                ) : (
                  <div
                    key={m.id}
                    title={m.alias || m.username}
                    className="w-6 h-6 rounded-lg bg-accent-soft border-2 border-[#13131d] flex items-center justify-center text-[9px] font-bold text-accent"
                  >
                    {m.username.slice(0, 2).toUpperCase()}
                  </div>
                )
              )}
              {members.length > 5 && (
                <div className="w-6 h-6 rounded-lg bg-white/10 border-2 border-[#13131d] flex items-center justify-center text-[9px] font-mono text-zinc-200">
                  +{members.length - 5}
                </div>
              )}
            </div>
          )}

          {/* Rich Feature Badges */}
          <div className="flex flex-wrap items-center gap-1">
            {sq.autoTile && (
              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-300 border border-sky-400/20">
                <Grid2x2 className="w-2.5 h-2.5" />
                Auto-Tile
              </span>
            )}
            {sq.enableWatchdog && (
              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-400/20">
                <ShieldCheck className="w-2.5 h-2.5" />
                Watchdog
              </span>
            )}
            {sq.overrideFps && (
              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-300 border border-amber-400/20 font-mono">
                <Gauge className="w-2.5 h-2.5" />
                {sq.overrideFps} FPS
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onLaunch(sq)}
          disabled={launching || sq.accountIds.length === 0}
          className="btn-primary w-full rounded-lg py-1.5 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
        >
          <Play className="w-3 h-3 fill-current" />
          Launch Squad
        </button>
      </div>
    );
  }
);

interface GameCoverTileProps {
  placeId: number;
  name: string;
  iconUrl: string | null;
  vipLink?: string | null;
  armed: boolean;
  launching: boolean;
  canLaunch: boolean;
  onFillTarget: (placeId: number, vipLink?: string | null) => void;
  onInstantLaunch: (placeId: number, vipLink?: string | null) => void;
}

const GameCoverTile = React.memo<GameCoverTileProps>(
  ({
    placeId,
    name,
    iconUrl,
    vipLink,
    armed,
    launching,
    canLaunch,
    onFillTarget,
    onInstantLaunch,
  }) => (
    <div
      onDoubleClick={() => {
        if (canLaunch && !launching) onInstantLaunch(placeId, vipLink);
      }}
      className={`group rounded-xl overflow-hidden flex flex-col transition-all ${
        armed ? "glass-card-selected ring-accent" : "glass-card"
      }`}
    >
      {/* Cover Art + Hover Overlay */}
      <div className="relative aspect-[16/10] bg-black/45 overflow-hidden">
        {iconUrl ? (
          <img
            src={iconUrl}
            alt={name}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full bg-accent-soft flex items-center justify-center text-accent">
            <RobloxTileSvg className="w-8 h-8 opacity-80" />
          </div>
        )}

        {/* Top badges */}
        <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
          {armed ? (
            <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold bg-black/75 text-white border border-accent">
              Armed
            </span>
          ) : (
            <span />
          )}
          {vipLink && (
            <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold bg-black/75 text-amber-300 border border-amber-400/35">
              VIP
            </span>
          )}
        </div>

        {/* Hover / Focus Action Overlay */}
        <div className="absolute inset-0 bg-black/72 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1.5 p-2.5">
          <button
            type="button"
            disabled={launching || !canLaunch}
            onClick={() => onInstantLaunch(placeId, vipLink)}
            className="btn-primary w-full rounded-lg py-1.5 px-2.5 text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
          >
            <Play className="w-3 h-3 fill-current" />
            Instant Launch
          </button>
          <button
            type="button"
            onClick={() => onFillTarget(placeId, vipLink)}
            className="btn-secondary w-full rounded-lg py-1 px-2.5 text-[10.5px] font-medium flex items-center justify-center gap-1.5 bg-black/60"
          >
            <Crosshair className="w-3 h-3 text-accent" />
            Fill Target
          </button>
        </div>
      </div>

      {/* Footer Info */}
      <div className="p-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-white truncate" title={name}>
            {name}
          </div>
          <div className="text-[10.5px] text-zinc-500 font-mono truncate">#{placeId}</div>
        </div>
        <button
          type="button"
          onClick={() => onFillTarget(placeId, vipLink)}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.07] shrink-0 transition-colors"
          title="Load into Quick Launchpad"
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
);

export const DashboardView: React.FC<Props> = React.memo(({
  accounts,
  squads,
  selectedIds,
  instances,
  watchdog,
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
  onFocusInstance,
  onKillInstance,
  onOpenAddModal,
  onNavigate,
  onRefreshAll,
  launching,
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const [busyPid, setBusyPid] = useState<number | null>(null);

  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const { validCount, expiredCount, inGameCount, totalRobux, robuxAccountCount } = useMemo(() => {
    let valid = 0;
    let expired = 0;
    let inGame = 0;
    let robux = 0;
    let robuxCount = 0;
    for (const a of accounts) {
      if (a.valid) valid++;
      else expired++;
      if (a.presence?.presenceType === 2) inGame++;
      if (a.robux != null) {
        robux += a.robux;
        robuxCount++;
      }
    }
    return {
      validCount: valid,
      expiredCount: expired,
      inGameCount: inGame,
      totalRobux: robux,
      robuxAccountCount: robuxCount,
    };
  }, [accounts]);

  const totalRamMb = useMemo(
    () => instances.reduce((sum, i) => sum + i.memoryMb, 0),
    [instances]
  );

  const launchTargetAccounts = useMemo(() => {
    if (selectedIds.length > 0) {
      return selectedIds
        .map((id) => accountMap.get(id))
        .filter((a): a is AccountView => Boolean(a));
    }
    return accounts.length > 0 ? [accounts[0]] : [];
  }, [selectedIds, accountMap, accounts]);

  const { watchdogByAccount, watchdogByPid } = useMemo(() => {
    const byAcc = new Map<string, WatchedSessionView>();
    const byPid = new Map<number, WatchedSessionView>();
    if (watchdog) {
      for (const s of watchdog.sessions) {
        byAcc.set(s.accountId, s);
        if (s.pid != null) byPid.set(s.pid, s);
      }
    }
    return { watchdogByAccount: byAcc, watchdogByPid: byPid };
  }, [watchdog]);

  const watchdogEnabled = watchdog?.enabled ?? false;
  const watchedCount = watchdog?.sessions.length ?? 0;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  const handleFocus = useCallback(
    async (hwnd: number) => {
      try {
        await onFocusInstance(hwnd);
      } catch {
        // handled by App toast if needed
      }
    },
    [onFocusInstance]
  );

  const handleKill = useCallback(
    async (pid: number) => {
      setBusyPid(pid);
      try {
        await onKillInstance(pid);
      } finally {
        setBusyPid((cur) => (cur === pid ? null : cur));
      }
    },
    [onKillInstance]
  );

  const handleFillGameTarget = useCallback(
    (pid: number, vip?: string | null) => {
      onChangePlaceId(String(pid));
      if (vip) {
        onChangeVipLink(vip);
      } else {
        onChangeVipLink("");
      }
    },
    [onChangePlaceId, onChangeVipLink]
  );

  const handleInstantLaunchGame = useCallback(
    (pid: number, vip?: string | null) => {
      onQuickLaunch({
        overridePlace: pid,
        overrideVip: vip ?? undefined,
      });
    },
    [onQuickLaunch]
  );

  const hasAnyTargetInput = Boolean(
    placeId.trim() || jobId.trim() || vipLink.trim() || followUser.trim()
  );

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Command Studio</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Modular multi-account launchpad, live instance rack, squads, and pinned game covers.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh Live Data
          </button>
          <button
            type="button"
            onClick={() => onOpenAddModal("login")}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-2"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Account
          </button>
        </div>
      </div>

      {/* Legacy RAM Migration Callout (if vault is empty and RAM exists) */}
      {accounts.length === 0 && vaultStatus?.ramDetectedPath && (
        <div className="glass-panel rounded-2xl p-5 border-accent bg-accent-soft flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 rounded-xl bg-accent-soft text-accent border border-accent">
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
            type="button"
            onClick={() => onOpenAddModal("ram")}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            One-Click Import RAM Vault
          </button>
        </div>
      )}

      {/* Top 4 Crisp KPI Bento Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Vault Accounts */}
        <button
          type="button"
          onClick={() => onNavigate("accounts")}
          className="glass-card rounded-2xl p-4 text-left flex flex-col justify-between"
        >
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Vault Accounts</span>
            <div className="p-1.5 rounded-lg bg-accent-soft border border-accent text-accent">
              <Users className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl font-semibold text-white font-mono">{accounts.length}</span>
            <span className="text-xs text-emerald-400 font-medium">{validCount} healthy</span>
            {expiredCount > 0 && (
              <span className="text-xs text-rose-400 font-medium">{expiredCount} expired</span>
            )}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5 flex items-center justify-between">
            <span>{selectedIds.length} armed for launch</span>
            <span className="text-accent inline-flex items-center gap-0.5">
              Vault <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
        </button>

        {/* KPI 2: Live Instances + RAM */}
        <button
          type="button"
          onClick={() => onNavigate("instances")}
          className="glass-card rounded-2xl p-4 text-left flex flex-col justify-between"
        >
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Live Instances</span>
            <div className="p-1.5 rounded-lg bg-emerald-500/12 border border-emerald-400/25 text-emerald-400">
              <MonitorPlay className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl font-semibold text-white font-mono">{instances.length}</span>
            <span className="text-xs text-zinc-300 font-mono">
              {totalRamMb.toLocaleString()} MB RAM
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5 flex items-center justify-between">
            <span>{inGameCount} In-Game presence</span>
            <span className="text-emerald-400 inline-flex items-center gap-0.5">
              HUD <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
        </button>

        {/* KPI 3: Combined Robux */}
        <div className="glass-card rounded-2xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-medium">
            <span>Combined Robux</span>
            <div className="p-1.5 rounded-lg bg-amber-500/12 border border-amber-400/25 text-amber-400">
              <RobuxSvg className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <RobuxSvg className="w-5 h-5 text-amber-300 shrink-0" />
            <span className="text-2xl font-semibold text-white font-mono">
              {totalRobux.toLocaleString()}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            Across {robuxAccountCount} synced account(s)
          </div>
        </div>

        {/* KPI 4: Auto-Tile & Watchdog */}
        <div className="glass-card rounded-2xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2 text-xs font-medium">
            <span className="text-zinc-400">Window & Watchdog</span>
            <button
              type="button"
              onClick={() => onNavigate("instances")}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors ${
                watchdogEnabled
                  ? "bg-emerald-500/12 text-emerald-300 border-emerald-400/25 hover:bg-emerald-500/20"
                  : "bg-white/[0.05] text-zinc-400 border-white/10 hover:text-zinc-200"
              }`}
              title="Open Live Instances & Watchdog HUD"
            >
              {watchdogEnabled ? (
                <ShieldCheck className="w-3 h-3" />
              ) : (
                <ShieldOff className="w-3 h-3" />
              )}
              {watchdogEnabled ? `Armed (${watchedCount})` : "Paused"}
            </button>
          </div>
          <button
            type="button"
            onClick={onTileWindows}
            disabled={instances.length === 0}
            className="btn-secondary w-full rounded-xl py-2 px-3 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Grid2x2 className="w-3.5 h-3.5 text-sky-400" />
            Auto-Tile {instances.length > 0 ? `${instances.length} Window(s)` : "Windows"}
          </button>
        </div>
      </div>

      {/* Main 12-Col Asymmetric Bento Row: Hero Quick-Launchpad (7) + Live Running Mini-Rack (5) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Hero Quick-Launchpad (7 cols) */}
        <div className="xl:col-span-7 glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-white">Multi-Account Quick Launchpad</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>Targeting</span>
                  <div className="inline-flex items-center gap-1.5">
                    {launchTargetAccounts.length > 0 && (
                      <div className="flex -space-x-1.5">
                        {launchTargetAccounts.slice(0, 4).map((acc) =>
                          acc.avatarUrl ? (
                            <img
                              key={acc.id}
                              src={acc.avatarUrl}
                              alt={acc.username}
                              loading="lazy"
                              decoding="async"
                              className="w-5 h-5 rounded-md object-cover border border-[#13131d] bg-zinc-900"
                            />
                          ) : (
                            <div
                              key={acc.id}
                              className="w-5 h-5 rounded-md bg-accent-soft border border-accent flex items-center justify-center text-[8px] font-bold text-accent"
                            >
                              {acc.username.slice(0, 2).toUpperCase()}
                            </div>
                          )
                        )}
                      </div>
                    )}
                    <span className="text-accent font-medium">
                      {selectedIds.length > 0
                        ? `${selectedIds.length} selected account(s)`
                        : accounts.length > 0
                        ? `${accounts[0].alias || accounts[0].username} (default)`
                        : "no accounts yet"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {hasAnyTargetInput && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangePlaceId("");
                      onChangeJobId("");
                      onChangeVipLink("");
                      onChangeFollowUser("");
                    }}
                    className="text-[11px] text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white/[0.05]"
                  >
                    <X className="w-3 h-3" />
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate("accounts")}
                  className="text-xs text-accent hover:brightness-125 inline-flex items-center gap-1 font-medium"
                >
                  Select Accounts <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Place ID (or paste game URL)
                </label>
                <input
                  value={placeId}
                  onChange={(e) => onChangePlaceId(extractPlaceId(e.target.value))}
                  placeholder="e.g. 2753915549"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Job ID (Optional)</label>
                <input
                  value={jobId}
                  onChange={(e) => onChangeJobId(e.target.value)}
                  placeholder="Specific server UUID..."
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">VIP / Share Link</label>
                <input
                  value={vipLink}
                  onChange={(e) => onChangeVipLink(e.target.value)}
                  placeholder="https://www.roblox.com/share?code=..."
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Or Follow Username</label>
                <input
                  value={followUser}
                  onChange={(e) => onChangeFollowUser(e.target.value)}
                  placeholder="Username or UserID"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onQuickLaunch()}
                disabled={launching || accounts.length === 0}
                className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold flex items-center gap-2 disabled:opacity-45"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {launching
                  ? "Launching..."
                  : launchTargetAccounts.length > 0
                  ? `Launch ${launchTargetAccounts.length} Account(s)`
                  : "Launch Selected"}
              </button>
              <button
                type="button"
                onClick={() => onQuickLaunch({ shuffle: true, lowest: false })}
                disabled={launching || accounts.length === 0 || !placeId.trim()}
                className="btn-secondary rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-1.5 disabled:opacity-45"
              >
                <Shuffle className="w-3.5 h-3.5 text-accent" />
                Shuffle Join
              </button>
              <button
                type="button"
                onClick={() => onQuickLaunch({ shuffle: true, lowest: true })}
                disabled={launching || accounts.length === 0 || !placeId.trim()}
                className="btn-secondary rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-1.5 disabled:opacity-45"
              >
                <Shuffle className="w-3.5 h-3.5 text-emerald-400" />
                Lowest Server
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigate("servers")}
              className="btn-secondary rounded-xl px-3 py-2.5 text-xs font-medium flex items-center gap-1.5"
              title="Browse public and VIP servers"
            >
              <Server className="w-3.5 h-3.5 text-sky-400" />
              Servers
            </button>
          </div>
        </div>

        {/* Live Running Mini-Rack (5 cols) */}
        <div className="xl:col-span-5 glass-panel rounded-2xl p-5 flex flex-col justify-between gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <MonitorPlay className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold text-white truncate">Live Instance Rack</h2>
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-mono bg-white/[0.06] text-zinc-200 border border-white/10">
                {instances.length}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                  watchdogEnabled
                    ? "bg-emerald-500/12 text-emerald-300 border-emerald-400/25"
                    : "bg-white/[0.04] text-zinc-400 border-white/[0.08]"
                }`}
              >
                {watchdogEnabled ? (
                  <ShieldCheck className="w-2.5 h-2.5" />
                ) : (
                  <ShieldOff className="w-2.5 h-2.5" />
                )}
                {watchdogEnabled ? "Watchdog" : "Idle"}
              </span>
              <button
                type="button"
                onClick={() => onNavigate("instances")}
                className="text-xs text-accent hover:brightness-125 inline-flex items-center gap-0.5 font-medium"
              >
                All <ArrowRightSvg className="w-3 h-3" />
              </button>
            </div>
          </div>

          {instances.length === 0 ? (
            <div className="flex-1 rounded-xl bg-white/[0.02] border border-dashed border-white/[0.08] p-5 flex flex-col items-center justify-center text-center gap-2 min-h-[175px]">
              <MonitorPlay className="w-6 h-6 text-zinc-600" />
              <div className="text-xs font-medium text-zinc-300">No Active Roblox Clients</div>
              <p className="text-[11px] text-zinc-500 max-w-[260px]">
                {watchedCount > 0
                  ? `${watchedCount} session(s) currently tracked by Watchdog. Open Live Instances to monitor or rejoin.`
                  : "Launch accounts from the Launchpad or a Squad to focus, tile, and monitor live clients here."}
              </p>
              {watchedCount > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate("instances")}
                  className="btn-secondary rounded-lg px-3 py-1 text-[11px] font-medium mt-1"
                >
                  Inspect Watchdog Sessions
                </button>
              )}
            </div>
          ) : (
            <div className="flex-1 space-y-2 max-h-[215px] overflow-y-auto pr-1">
              {instances.map((inst) => {
                const matchedAcc = inst.accountId ? accountMap.get(inst.accountId) : undefined;
                const matchedSession =
                  (inst.accountId ? watchdogByAccount.get(inst.accountId) : undefined) ??
                  watchdogByPid.get(inst.pid);
                return (
                  <MiniInstanceRow
                    key={inst.pid}
                    inst={inst}
                    account={matchedAcc}
                    session={matchedSession}
                    busy={busyPid === inst.pid}
                    onFocus={handleFocus}
                    onKill={handleKill}
                  />
                );
              })}
            </div>
          )}

          <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-500 font-mono">
              {instances.length > 0
                ? `${totalRamMb.toLocaleString()} MB total | ${watchedCount} watched`
                : `Watchdog: ${watchdogEnabled ? "Armed" : "Paused"}`}
            </span>
            <button
              type="button"
              onClick={() => onNavigate("instances")}
              className="btn-secondary rounded-lg px-2.5 py-1 text-[11px] font-medium inline-flex items-center gap-1"
            >
              Open Live Instances <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* 1-Click Launch Squads Bento Strip */}
      <div className="glass-panel rounded-2xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-accent" />
            <h3 className="text-sm font-semibold text-white">1-Click Launch Squads</h3>
            {squads.length > 0 && (
              <span className="accent-badge text-[11px] px-2 py-0.5 rounded-full font-mono">
                {squads.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigate("squads")}
            className="text-xs text-accent hover:brightness-125 inline-flex items-center gap-1 font-medium"
          >
            {squads.length > 4
              ? `View All ${squads.length} Squads`
              : squads.length > 0
              ? "Manage Squads"
              : "Create Squad"}{" "}
            <ArrowRightSvg className="w-3.5 h-3.5" />
          </button>
        </div>

        {squads.length === 0 ? (
          <div className="rounded-xl px-4 py-3.5 bg-white/[0.02] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-zinc-400">
              Save reusable multi-account presets with game target, FPS override, Auto-Tile, and Watchdog.
            </span>
            <button
              type="button"
              onClick={() => onNavigate("squads")}
              className="btn-secondary rounded-xl px-3.5 py-1.5 text-xs font-medium"
            >
              Open Squad Builder
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {squads.slice(0, 4).map((sq) => (
              <SquadBentoTile
                key={sq.id}
                sq={sq}
                accountMap={accountMap}
                launching={launching}
                onLaunch={onLaunchSquad}
              />
            ))}
          </div>
        )}
      </div>

      {/* Favorite & Recent Game Cover Grids */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Favorite Games */}
        <div className="glass-panel rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">Favorite Games</h3>
              {favorites.length > 0 && (
                <span className="text-[10.5px] font-mono text-zinc-500">({favorites.length})</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate("servers")}
              className="text-xs text-accent hover:brightness-125 inline-flex items-center gap-1 font-medium"
            >
              Browse Servers <ArrowRightSvg className="w-3.5 h-3.5" />
            </button>
          </div>

          {favorites.length === 0 ? (
            <div className="rounded-xl py-10 px-4 text-center bg-white/[0.02] border border-dashed border-white/[0.07]">
              <div className="text-xs text-zinc-400">
                Star any game in the Server Browser to pin cover tiles here for 1-click launching.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {favorites.slice(0, 6).map((fav) => (
                <GameCoverTile
                  key={fav.placeId}
                  placeId={fav.placeId}
                  name={fav.name}
                  iconUrl={fav.iconUrl}
                  vipLink={fav.privateServer}
                  armed={placeId.trim() === String(fav.placeId)}
                  launching={launching}
                  canLaunch={accounts.length > 0}
                  onFillTarget={handleFillGameTarget}
                  onInstantLaunch={handleInstantLaunchGame}
                />
              ))}
            </div>
          )}
        </div>

        {/* Recently Played */}
        <div className="glass-panel rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">Recently Played</h3>
              {recents.length > 0 && (
                <span className="text-[10.5px] font-mono text-zinc-500">({recents.length})</span>
              )}
            </div>
            <span className="text-[11px] text-zinc-500">Hover tile to launch or fill</span>
          </div>

          {recents.length === 0 ? (
            <div className="rounded-xl py-10 px-4 text-center bg-white/[0.02] border border-dashed border-white/[0.07]">
              <div className="text-xs text-zinc-400">
                Games you launch via ObsidianRBX will appear here with 1-click cover art.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {recents.slice(0, 6).map((rec) => (
                <GameCoverTile
                  key={rec.placeId}
                  placeId={rec.placeId}
                  name={rec.name}
                  iconUrl={rec.iconUrl}
                  armed={placeId.trim() === String(rec.placeId)}
                  launching={launching}
                  canLaunch={accounts.length > 0}
                  onFillTarget={handleFillGameTarget}
                  onInstantLaunch={handleInstantLaunchGame}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
