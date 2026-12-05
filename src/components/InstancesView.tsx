import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Columns2,
  Columns3,
  Columns4,
  Cpu,
  Crosshair,
  EyeOff,
  Focus,
  Grid2x2,
  Keyboard,
  Maximize2,
  Monitor,
  MonitorPlay,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  ShieldCheck,
  ShieldOff,
  Skull,
  Terminal,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type {
  AccountView,
  RunningInstance,
  WatchedSessionView,
  WatchdogLogEntry,
  WatchdogStatusSnapshot,
} from "../types";

interface Props {
  instances: RunningInstance[];
  accounts: AccountView[];
  watchdog: WatchdogStatusSnapshot | null;
  watchdogEnabled: boolean;
  tileHotkey: string;
  onRefresh: () => Promise<void>;
  onWatchdogUpdated: (snap: WatchdogStatusSnapshot) => void;
  onToggleWatchdog: (enabled: boolean) => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

type GridPreset = "auto" | 2 | 3 | 4;

interface MergedInstance {
  inst: RunningInstance;
  account: AccountView | null;
  session: WatchedSessionView | null;
  effectiveStatus: string;
  displayLabel: string;
  usernameHandle: string | null;
}

interface OfflineSessionItem {
  session: WatchedSessionView;
  account: AccountView | null;
  effectiveStatus: string;
}

interface VirtualBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
  isMultiDisplay: boolean;
}

function watchdogStatusStyle(status: string): string {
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
    case "Paused":
      return "bg-zinc-500/15 text-zinc-300 border-zinc-400/25";
    default:
      return "bg-white/[0.04] text-zinc-400 border-white/10";
  }
}

function watchdogDotClass(status: string): string {
  switch (status) {
    case "Connected":
      return "bg-emerald-400";
    case "Starting":
    case "Relaunching":
      return "bg-sky-400 animate-pulse";
    case "Disconnected":
      return "bg-amber-400";
    case "Crashed":
    case "MaxRetries":
      return "bg-rose-400";
    case "Paused":
      return "bg-zinc-400";
    default:
      return "bg-zinc-500";
  }
}

function formatRetryCounter(session: WatchedSessionView): string {
  return `${session.retriesUsed}/${session.maxRetries === 0 ? "inf" : session.maxRetries}`;
}

function formatSessionTarget(session: WatchedSessionView): string | null {
  if (session.vipLink) return "VIP Server";
  if (session.followUsername) return `Follow @${session.followUsername}`;
  if (session.placeId) return `Place #${session.placeId}`;
  return null;
}

function computeGridDimensions(count: number, preset: GridPreset): { cols: number; rows: number } {
  const safeCount = Math.max(1, count);
  const cols =
    preset === "auto"
      ? Math.min(safeCount, Math.ceil(Math.sqrt(safeCount)))
      : Math.min(safeCount, preset);
  const rows = Math.ceil(safeCount / cols);
  return { cols, rows };
}

function presetLabel(preset: GridPreset): string {
  return preset === "auto" ? "Auto Grid" : `${preset} Col`;
}

function initialsFor(label: string): string {
  const cleaned = label.replace(/^@/, "").trim();
  if (!cleaned) return "RB";
  return cleaned.slice(0, 2).toUpperCase();
}

interface AccountAvatarProps {
  avatarUrl: string | null;
  label: string;
  status: string;
  size?: "sm" | "md";
}

const AccountAvatar = React.memo<AccountAvatarProps>(
  ({ avatarUrl, label, status, size = "md" }) => {
    const dim = size === "sm" ? "w-8 h-8 rounded-lg text-[10px]" : "w-10 h-10 rounded-xl text-xs";
    const dotSize = size === "sm" ? "w-2.5 h-2.5 -bottom-0.5 -right-0.5" : "w-3 h-3 -bottom-0.5 -right-0.5";

    return (
      <div className="relative shrink-0">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={label}
            loading="lazy"
            decoding="async"
            className={`${dim} object-cover bg-black/40 border border-white/10`}
          />
        ) : (
          <div
            className={`${dim} bg-accent-soft text-accent border border-accent font-semibold flex items-center justify-center`}
          >
            {initialsFor(label)}
          </div>
        )}
        <span
          className={`absolute ${dotSize} rounded-full ring-2 ring-[#11111a] ${watchdogDotClass(
            status
          )}`}
          title={`Watchdog: ${status}`}
        />
      </div>
    );
  }
);

interface MonitorMinimapProps {
  items: MergedInstance[];
  bounds: VirtualBounds;
  hoverGrid: GridPreset | null;
  hoveredPid: number | null;
  onHoverPid: (pid: number | null) => void;
  onFocus: (hwnd: number) => void;
}

const MonitorMinimap = React.memo<MonitorMinimapProps>(
  ({ items, bounds, hoverGrid, hoveredPid, onHoverPid, onFocus }) => {
    const positioned = useMemo(
      () =>
        items.filter(
          (item) =>
            item.inst.rect !== null && item.inst.rect.width > 0 && item.inst.rect.height > 0
        ),
      [items]
    );

    const pendingPlacement = useMemo(
      () =>
        items.filter(
          (item) =>
            item.inst.rect === null || item.inst.rect.width <= 0 || item.inst.rect.height <= 0
        ),
      [items]
    );

    const tileable = useMemo(
      () => items.filter((item) => item.inst.hwnd !== 0),
      [items]
    );

    const previewGrid = useMemo(() => {
      if (hoverGrid === null || tileable.length === 0) return null;
      const { cols, rows } = computeGridDimensions(tileable.length, hoverGrid);
      return {
        cols,
        rows,
        label: presetLabel(hoverGrid),
        cells: tileable,
      };
    }, [hoverGrid, tileable]);

    return (
      <div className="space-y-2">
        {/* Hardware Monitor Bezel */}
        <div className="rounded-2xl p-2 bg-black/55 border border-white/[0.09] shadow-inner">
          {/* 16:9 Virtual Display Canvas */}
          <div
            className="relative w-full aspect-[16/9] rounded-xl overflow-hidden bg-[#090910] border border-white/[0.07]"
            style={{
              backgroundImage:
                "radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px)",
              backgroundSize: "18px 18px",
            }}
          >
            {/* Subtle Corner HUD Badges */}
            <div className="absolute top-2 left-2.5 z-10 pointer-events-none flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-md bg-black/75 text-zinc-300 border border-white/10">
                <Monitor className="w-3 h-3 text-accent" />
                {bounds.width}x{bounds.height}
                {bounds.isMultiDisplay ? " Virtual" : " Work Area"}
              </span>
              {positioned.length > 0 && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-black/75 text-zinc-400 border border-white/10">
                  {positioned.length} mapped
                </span>
              )}
            </div>

            {previewGrid && (
              <div className="absolute top-2 right-2.5 z-30 pointer-events-none">
                <span className="accent-badge inline-flex items-center gap-1.5 text-[10px] font-mono px-2 py-0.5 rounded-md">
                  <Grid2x2 className="w-3 h-3" />
                  Preview: {previewGrid.label} ({previewGrid.cols}x{previewGrid.rows})
                </span>
              </div>
            )}

            {/* Standby State */}
            {items.length === 0 ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pb-5">
                <div className="w-11 h-11 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-center mb-2.5">
                  <MonitorPlay className="w-5 h-5 text-zinc-500" />
                </div>
                <div className="text-xs font-semibold text-zinc-300">
                  Virtual Monitor Standby
                </div>
                <div className="text-[11px] text-zinc-500 max-w-xs mt-1">
                  Active Roblox windows appear here in real time. Click any window tile to focus it instantly.
                </div>
              </div>
            ) : (
              /* Live Window Layer (reserves subtle taskbar band at bottom) */
              <div className="absolute inset-x-0 top-0 bottom-5">
                {positioned.map((item) => {
                  const rect = item.inst.rect!;
                  const rawLeft = ((rect.x - bounds.minX) / bounds.width) * 100;
                  const rawTop = ((rect.y - bounds.minY) / bounds.height) * 100;
                  const rawW = (rect.width / bounds.width) * 100;
                  const rawH = (rect.height / bounds.height) * 100;
                  const widthPct = Math.max(8, Math.min(100, rawW));
                  const heightPct = Math.max(12, Math.min(100, rawH));
                  const leftPct = Math.max(0, Math.min(100 - widthPct, rawLeft));
                  const topPct = Math.max(0, Math.min(100 - heightPct, rawTop));
                  const isHighlighted = hoveredPid === item.inst.pid;

                  return (
                    <button
                      key={item.inst.pid}
                      type="button"
                      disabled={!item.inst.hwnd}
                      onClick={() => onFocus(item.inst.hwnd)}
                      onMouseEnter={() => onHoverPid(item.inst.pid)}
                      onMouseLeave={() => onHoverPid(null)}
                      title={`Click to focus ${item.displayLabel} (PID ${item.inst.pid}, ${rect.width}x${rect.height})`}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                      }}
                      className={`group absolute rounded-lg overflow-hidden text-left transition-all duration-150 flex flex-col justify-between p-1.5 border backdrop-blur-sm ${
                        previewGrid ? "opacity-35" : "opacity-100"
                      } ${
                        isHighlighted
                          ? "z-20 bg-accent-soft border-accent ring-accent"
                          : "z-10 bg-[#151522]/90 border-white/15 hover:border-accent hover:bg-[#1a1a2c]/95"
                      } disabled:cursor-not-allowed`}
                    >
                      {/* Mini Window Titlebar */}
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${watchdogDotClass(
                              item.effectiveStatus
                            )}`}
                          />
                          <span className="text-[10.5px] font-semibold text-white truncate">
                            {item.displayLabel}
                          </span>
                        </div>
                        <span className="text-[9.5px] font-mono px-1 py-0.5 rounded bg-black/55 text-zinc-300 border border-white/10 shrink-0">
                          {item.inst.memoryMb}M
                        </span>
                      </div>

                      {/* Center Focus Cue on Hover */}
                      <div className="hidden sm:flex items-center justify-center my-auto pointer-events-none">
                        <span
                          className={`inline-flex items-center gap-1 text-[9.5px] font-medium px-1.5 py-0.5 rounded-md transition-opacity ${
                            isHighlighted
                              ? "opacity-100 accent-badge"
                              : "opacity-0 group-hover:opacity-100 accent-badge"
                          }`}
                        >
                          <Crosshair className="w-2.5 h-2.5" />
                          Focus
                        </span>
                      </div>

                      {/* Bottom Metadata Strip */}
                      <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-zinc-400 min-w-0">
                        <span className="truncate">PID {item.inst.pid}</span>
                        <span className="shrink-0">
                          {rect.width}x{rect.height}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Live Dashed Ghost Grid Hover Preview */}
            {previewGrid && (
              <div
                className="absolute inset-x-0 top-0 bottom-5 z-20 pointer-events-none p-2 grid gap-1.5"
                style={{
                  gridTemplateColumns: `repeat(${previewGrid.cols}, minmax(0, 1fr))`,
                  gridTemplateRows: `repeat(${previewGrid.rows}, minmax(0, 1fr))`,
                }}
              >
                {previewGrid.cells.map((cell, idx) => (
                  <div
                    key={`ghost-${cell.inst.pid}`}
                    className="rounded-lg border-2 border-dashed border-accent bg-accent-soft flex flex-col justify-between p-1.5 overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className="text-[9.5px] font-mono font-semibold text-accent shrink-0">
                        #{idx + 1}
                      </span>
                      <span className="text-[10px] font-medium text-white truncate">
                        {cell.displayLabel}
                      </span>
                    </div>
                    <div className="text-[9px] font-mono text-zinc-300 truncate">
                      Snap slot {idx + 1}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Virtual Taskbar Strip */}
            <div className="absolute inset-x-0 bottom-0 h-5 bg-black/80 border-t border-white/[0.08] px-2.5 flex items-center justify-between pointer-events-none">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-sm bg-accent-soft border border-accent shrink-0" />
                <span className="text-[9px] font-mono text-zinc-500 uppercase tracking-wider truncate">
                  Primary Desktop Work Area
                </span>
              </div>
              <div className="flex items-center gap-1">
                {items.slice(0, 10).map((item) => (
                  <span
                    key={`tb-${item.inst.pid}`}
                    className={`h-1.5 rounded-full transition-all ${
                      hoveredPid === item.inst.pid
                        ? "w-4 bg-white"
                        : `w-2 ${watchdogDotClass(item.effectiveStatus)}`
                    }`}
                  />
                ))}
                {items.length > 10 && (
                  <span className="text-[9px] font-mono text-zinc-500">
                    +{items.length - 10}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Pending-Bounds Running Processes Strip */}
        {pendingPlacement.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-zinc-400">
            <span className="text-zinc-500">Pending window bounds:</span>
            {pendingPlacement.map((item) => (
              <button
                key={`pend-${item.inst.pid}`}
                type="button"
                disabled={!item.inst.hwnd}
                onClick={() => onFocus(item.inst.hwnd)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-white/[0.04] border border-white/10 text-zinc-300 hover:border-accent disabled:opacity-60"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${watchdogDotClass(item.effectiveStatus)}`}
                />
                <span>{item.displayLabel}</span>
                <span className="font-mono text-[10px] text-zinc-500">
                  PID {item.inst.pid}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
);

interface UnifiedInstanceCardProps {
  item: MergedInstance;
  isHighlighted: boolean;
  rejoining: boolean;
  busy: boolean;
  watchdogEnabled: boolean;
  onHoverPid: (pid: number | null) => void;
  onFocus: (hwnd: number) => void;
  onKill: (pid: number) => void;
  onPauseToggle: (accountId: string, paused: boolean) => void;
  onForceRejoin: (accountId: string, username: string) => void;
  onUnwatch: (accountId: string) => void;
}

const UnifiedInstanceCard = React.memo<UnifiedInstanceCardProps>(
  ({
    item,
    isHighlighted,
    rejoining,
    busy,
    watchdogEnabled,
    onHoverPid,
    onFocus,
    onKill,
    onPauseToggle,
    onForceRejoin,
    onUnwatch,
  }) => {
    const { inst, account, session, effectiveStatus, displayLabel, usernameHandle } = item;
    const targetLabel = session ? formatSessionTarget(session) : null;

    return (
      <div
        onMouseEnter={() => onHoverPid(inst.pid)}
        onMouseLeave={() => onHoverPid(null)}
        className={`${
          isHighlighted ? "glass-card-selected" : "glass-card"
        } rounded-2xl p-4 flex flex-col justify-between gap-3`}
      >
        {/* Top Identity & Watchdog State Pill */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <AccountAvatar
              avatarUrl={account?.avatarUrl ?? null}
              label={displayLabel}
              status={effectiveStatus}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-sm font-semibold text-white truncate">
                  {displayLabel}
                </span>
                {account?.group && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-zinc-300 border border-white/10 shrink-0">
                    {account.group}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-zinc-400 truncate">
                {usernameHandle && account?.alias
                  ? `${usernameHandle} - ${inst.windowTitle || "Roblox"}`
                  : inst.windowTitle || "Roblox"}
              </div>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium border shrink-0 ${watchdogStatusStyle(
              effectiveStatus
            )}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${watchdogDotClass(effectiveStatus)}`} />
            {effectiveStatus}
          </span>
        </div>

        {/* Process Telemetry Strip */}
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <div className="rounded-xl bg-black/30 px-2.5 py-1.5 border border-white/[0.05]">
            <div className="text-[10px] text-zinc-500">PID</div>
            <div className="font-mono text-zinc-200 mt-0.5 truncate">{inst.pid}</div>
          </div>
          <div className="rounded-xl bg-black/30 px-2.5 py-1.5 border border-white/[0.05]">
            <div className="text-[10px] text-zinc-500 flex items-center gap-1">
              <Cpu className="w-2.5 h-2.5" /> RAM
            </div>
            <div className="font-mono text-zinc-200 mt-0.5 truncate">{inst.memoryMb} MB</div>
          </div>
          <div className="rounded-xl bg-black/30 px-2.5 py-1.5 border border-white/[0.05]">
            <div className="text-[10px] text-zinc-500 flex items-center gap-1">
              <Maximize2 className="w-2.5 h-2.5" /> Window
            </div>
            <div className="font-mono text-zinc-200 mt-0.5 truncate">
              {inst.rect ? `${inst.rect.width}x${inst.rect.height}` : "Pending"}
            </div>
          </div>
        </div>

        {/* Watchdog Session Telemetry Strip */}
        <div className="rounded-xl bg-black/35 border border-white/[0.06] px-3 py-2 space-y-1">
          {session ? (
            <>
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1 font-mono text-zinc-300 shrink-0">
                    <Activity className="w-3 h-3 text-accent" />
                    Retries {formatRetryCounter(session)}
                  </span>
                  {targetLabel && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 border border-white/[0.07] truncate">
                      {targetLabel}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onUnwatch(session.accountId)}
                  className="p-1 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 shrink-0"
                  title="Stop watching this session"
                >
                  <EyeOff className="w-3 h-3" />
                </button>
              </div>
              <div
                className="text-[11px] text-zinc-400 truncate"
                title={session.lastEvent}
              >
                {session.lastEvent}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
              <span className="truncate">
                {watchdogEnabled
                  ? "Manual or external launch - not enrolled in Watchdog"
                  : "Watchdog paused - arm in header to auto-enroll launches"}
              </span>
              <span className="font-mono text-[10px] text-zinc-600 shrink-0">0/0</span>
            </div>
          )}
        </div>

        {/* Inline Action Row */}
        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => onFocus(inst.hwnd)}
            disabled={!inst.hwnd}
            className="btn-secondary flex-1 rounded-xl px-2.5 py-1.5 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Focus className="w-3.5 h-3.5 text-accent" />
            Focus
          </button>

          {session && (
            <>
              <button
                type="button"
                onClick={() => onForceRejoin(session.accountId, session.username)}
                disabled={busy || rejoining}
                className="btn-secondary rounded-xl px-2.5 py-1.5 text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-40"
                title="Force Rejoin session now"
              >
                <RotateCw
                  className={`w-3.5 h-3.5 text-accent ${rejoining ? "animate-spin" : ""}`}
                />
                Rejoin
              </button>
              <button
                type="button"
                onClick={() => onPauseToggle(session.accountId, !session.paused)}
                className="btn-secondary rounded-xl px-2.5 py-1.5 text-xs font-medium flex items-center justify-center gap-1"
                title={session.paused ? "Resume Watchdog monitoring" : "Pause Watchdog monitoring"}
              >
                {session.paused ? (
                  <>
                    <Play className="w-3.5 h-3.5 text-emerald-400" />
                    Resume
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5 text-amber-300" />
                    Pause
                  </>
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onKill(inst.pid)}
            className="rounded-xl px-2.5 py-1.5 text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 flex items-center justify-center gap-1"
            title={`Terminate PID ${inst.pid}`}
          >
            <Skull className="w-3.5 h-3.5" />
            Kill
          </button>
        </div>
      </div>
    );
  }
);

interface OfflineSessionRowProps {
  item: OfflineSessionItem;
  busy: boolean;
  rejoining: boolean;
  onPauseToggle: (accountId: string, paused: boolean) => void;
  onForceRejoin: (accountId: string, username: string) => void;
  onUnwatch: (accountId: string) => void;
}

const OfflineSessionRow = React.memo<OfflineSessionRowProps>(
  ({ item, busy, rejoining, onPauseToggle, onForceRejoin, onUnwatch }) => {
    const { session: s, account, effectiveStatus } = item;
    const displayName = account?.alias || `@${s.username}`;
    const targetLabel = formatSessionTarget(s);

    return (
      <div className="rounded-xl bg-black/30 border border-white/[0.06] hover:border-white/15 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 transition-colors">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <AccountAvatar
            avatarUrl={account?.avatarUrl ?? null}
            label={displayName}
            status={effectiveStatus}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-white truncate">{displayName}</span>
              {account?.alias && (
                <span className="text-[11px] text-zinc-400">@{s.username}</span>
              )}
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${watchdogStatusStyle(
                  effectiveStatus
                )}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${watchdogDotClass(effectiveStatus)}`} />
                {effectiveStatus}
              </span>
              <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-300 border border-white/[0.07]">
                Retries {formatRetryCounter(s)}
              </span>
              {targetLabel && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 border border-white/[0.07]">
                  {targetLabel}
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-400 truncate mt-0.5" title={s.lastEvent}>
              {s.lastEvent}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onForceRejoin(s.accountId, s.username)}
            disabled={busy || rejoining}
            className="btn-primary rounded-lg px-2.5 py-1.5 text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-40"
          >
            <RotateCw className={`w-3 h-3 ${rejoining ? "animate-spin" : ""}`} />
            Rejoin Now
          </button>
          <button
            type="button"
            onClick={() => onPauseToggle(s.accountId, !s.paused)}
            className="btn-secondary rounded-lg px-2.5 py-1.5 text-[11px] inline-flex items-center gap-1"
            title={s.paused ? "Resume watching" : "Pause watching"}
          >
            {s.paused ? (
              <>
                <Play className="w-3 h-3 text-emerald-400" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-3 h-3 text-amber-300" />
                Pause
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onUnwatch(s.accountId)}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
            title="Unwatch session"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }
);

interface WatchdogConsoleProps {
  logs: WatchdogLogEntry[];
  open: boolean;
  onToggle: () => void;
  totalWatchedCount: number;
  onClearAllWatched: () => void;
}

const WatchdogActivityConsole = React.memo<WatchdogConsoleProps>(
  ({ logs, open, onToggle, totalWatchedCount, onClearAllWatched }) => {
    const [errorsOnly, setErrorsOnly] = useState(false);

    const visibleLogs = useMemo(() => {
      if (!errorsOnly) return logs;
      return logs.filter((l) => l.level === "error" || l.level === "warn");
    }, [logs, errorsOnly]);

    const latest = logs[0] ?? null;

    return (
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onToggle}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
          >
            <Terminal className="w-4 h-4 text-accent shrink-0" />
            <span className="text-xs font-semibold text-white shrink-0">
              Watchdog Activity Console
            </span>
            <span
              className={`text-[10.5px] font-mono px-2 py-0.5 rounded-full shrink-0 ${
                logs.length > 0
                  ? "accent-badge"
                  : "bg-white/[0.04] text-zinc-400 border border-white/10"
              }`}
            >
              {logs.length} {logs.length === 1 ? "event" : "events"}
            </span>
            {!open && latest && (
              <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 truncate min-w-0 ml-1">
                <span className="text-zinc-600 shrink-0">{latest.timestamp}</span>
                <span className="text-accent shrink-0">[{latest.username}]</span>
                <span className="truncate">{latest.message}</span>
              </span>
            )}
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {totalWatchedCount > 0 && (
              <button
                type="button"
                onClick={onClearAllWatched}
                className="btn-secondary rounded-lg px-2.5 py-1 text-[11px] flex items-center gap-1 text-zinc-300"
                title="Clear all watched sessions"
              >
                <Trash2 className="w-3 h-3 text-zinc-400" />
                Clear Watched ({totalWatchedCount})
              </button>
            )}
            <button
              type="button"
              onClick={onToggle}
              className="btn-secondary rounded-lg px-2.5 py-1 text-[11px] flex items-center gap-1"
              aria-expanded={open}
            >
              {open ? (
                <>
                  Hide
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Expand
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {open && (
          <div className="border-t border-white/[0.07] px-4 py-3 space-y-2.5 bg-black/25">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-zinc-500">
                Live stream from <code>%LocalAppData%\Roblox\logs</code> and Watchdog state engine
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setErrorsOnly(false)}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] transition-colors ${
                    !errorsOnly
                      ? "accent-badge"
                      : "bg-white/[0.03] text-zinc-400 border border-white/10 hover:text-zinc-200"
                  }`}
                >
                  All ({logs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setErrorsOnly(true)}
                  className={`px-2 py-0.5 rounded-md border text-[10.5px] transition-colors ${
                    errorsOnly
                      ? "bg-amber-500/15 text-amber-300 border-amber-400/30"
                      : "bg-white/[0.03] text-zinc-400 border-white/10 hover:text-zinc-200"
                  }`}
                >
                  Warnings / Errors
                </button>
              </div>
            </div>

            {visibleLogs.length === 0 ? (
              <div className="rounded-xl bg-black/45 border border-white/[0.05] py-5 text-center text-xs text-zinc-500 font-mono">
                {errorsOnly
                  ? "No warnings or errors logged in the active Watchdog buffer."
                  : "No Watchdog events recorded yet."}
              </div>
            ) : (
              <div className="rounded-xl bg-black/55 border border-white/[0.06] p-3 max-h-56 overflow-y-auto font-mono text-[11px] space-y-1.5">
                {visibleLogs.map((entry, idx) => (
                  <div
                    key={`${entry.timestamp}-${entry.username}-${idx}`}
                    className="flex items-start gap-2 leading-relaxed"
                  >
                    <span className="text-zinc-600 shrink-0">{entry.timestamp}</span>
                    <span
                      className={`text-[9.5px] uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                        entry.level === "error"
                          ? "bg-rose-500/15 text-rose-300 border-rose-400/25"
                          : entry.level === "warn"
                          ? "bg-amber-500/15 text-amber-300 border-amber-400/25"
                          : entry.level === "success"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/25"
                          : "bg-white/[0.05] text-zinc-400 border-white/10"
                      }`}
                    >
                      {entry.level}
                    </span>
                    <span className="text-accent shrink-0">[{entry.username}]</span>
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
            )}
          </div>
        )}
      </div>
    );
  }
);

export const InstancesView: React.FC<Props> = React.memo(
  ({
    instances,
    accounts,
    watchdog,
    watchdogEnabled,
    tileHotkey,
    onRefresh,
    onWatchdogUpdated,
    onToggleWatchdog,
    onToast,
  }) => {
    const [busy, setBusy] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [togglingWatchdog, setTogglingWatchdog] = useState(false);
    const [rejoiningAccountId, setRejoiningAccountId] = useState<string | null>(null);
    const [killAllArmed, setKillAllArmed] = useState(false);
    const [hoverGrid, setHoverGrid] = useState<GridPreset | null>(null);
    const [hoveredPid, setHoveredPid] = useState<number | null>(null);
    const [consoleOpen, setConsoleOpen] = useState(false);

    // Auto-reset 2-click Kill All arming after 4 seconds or when no instances remain
    useEffect(() => {
      if (!killAllArmed) return;
      if (instances.length === 0) {
        setKillAllArmed(false);
        return;
      }
      const timer = window.setTimeout(() => setKillAllArmed(false), 4000);
      return () => window.clearTimeout(timer);
    }, [killAllArmed, instances.length]);

    // Clear grid preview if all instances disappear
    useEffect(() => {
      if (instances.length === 0) {
        setHoverGrid(null);
        setHoveredPid(null);
      }
    }, [instances.length]);

    // Merge live instances with matched Watchdog sessions and Account views (O(1) map lookups)
    const { mergedInstances, offlineSessions } = useMemo(() => {
      const accountById = new Map<string, AccountView>();
      const accountByTracker = new Map<string, AccountView>();
      const accountByUsername = new Map<string, AccountView>();

      for (const acc of accounts) {
        accountById.set(acc.id, acc);
        if (acc.browserTrackerId) {
          accountByTracker.set(acc.browserTrackerId, acc);
        }
        if (acc.username) {
          accountByUsername.set(acc.username.toLowerCase(), acc);
        }
      }

      const sessions = watchdog?.sessions ?? [];
      const sessionByAccountId = new Map<string, WatchedSessionView>();
      const sessionByPid = new Map<number, WatchedSessionView>();
      const sessionByTracker = new Map<string, WatchedSessionView>();

      for (const s of sessions) {
        sessionByAccountId.set(s.accountId, s);
        if (s.pid !== null) {
          sessionByPid.set(s.pid, s);
        }
        if (s.browserTrackerId) {
          sessionByTracker.set(s.browserTrackerId, s);
        }
      }

      const claimedSessionIds = new Set<string>();
      const merged: MergedInstance[] = [];

      for (const inst of instances) {
        let matchedSession: WatchedSessionView | null = null;
        const candidates: Array<WatchedSessionView | undefined> = [
          inst.accountId ? sessionByAccountId.get(inst.accountId) : undefined,
          sessionByPid.get(inst.pid),
          inst.trackerId ? sessionByTracker.get(inst.trackerId) : undefined,
        ];
        for (const cand of candidates) {
          if (cand && !claimedSessionIds.has(cand.accountId)) {
            matchedSession = cand;
            claimedSessionIds.add(cand.accountId);
            break;
          }
        }

        const matchedAccount =
          (inst.accountId ? accountById.get(inst.accountId) : undefined) ??
          (matchedSession ? accountById.get(matchedSession.accountId) : undefined) ??
          (inst.trackerId ? accountByTracker.get(inst.trackerId) : undefined) ??
          (matchedSession?.browserTrackerId
            ? accountByTracker.get(matchedSession.browserTrackerId)
            : undefined) ??
          (inst.username ? accountByUsername.get(inst.username.toLowerCase()) : undefined) ??
          (matchedSession?.username
            ? accountByUsername.get(matchedSession.username.toLowerCase())
            : undefined) ??
          null;

        const effectiveStatus = matchedSession
          ? matchedSession.paused
            ? "Paused"
            : matchedSession.status
          : "Unwatched";

        const rawUsername = inst.username || matchedSession?.username || matchedAccount?.username || null;
        const usernameHandle = rawUsername ? `@${rawUsername}` : null;
        const displayLabel =
          matchedAccount?.alias || usernameHandle || `Client PID ${inst.pid}`;

        merged.push({
          inst,
          account: matchedAccount,
          session: matchedSession,
          effectiveStatus,
          displayLabel,
          usernameHandle,
        });
      }

      const offline: OfflineSessionItem[] = [];
      for (const s of sessions) {
        if (claimedSessionIds.has(s.accountId)) continue;
        const acc =
          accountById.get(s.accountId) ??
          (s.browserTrackerId ? accountByTracker.get(s.browserTrackerId) : undefined) ??
          accountByUsername.get(s.username.toLowerCase()) ??
          null;
        offline.push({
          session: s,
          account: acc,
          effectiveStatus: s.paused ? "Paused" : s.status,
        });
      }

      return { mergedInstances: merged, offlineSessions: offline };
    }, [accounts, instances, watchdog?.sessions]);

    // Compute virtual monitor bounding box across all live instances (default 1920x1080)
    const virtualBounds = useMemo<VirtualBounds>(() => {
      let minX = 0;
      let minY = 0;
      let maxX = 1920;
      let maxY = 1080;

      for (const inst of instances) {
        if (!inst.rect || inst.rect.width <= 0 || inst.rect.height <= 0) continue;
        minX = Math.min(minX, inst.rect.x);
        minY = Math.min(minY, inst.rect.y);
        maxX = Math.max(maxX, inst.rect.x + inst.rect.width);
        maxY = Math.max(maxY, inst.rect.y + inst.rect.height);
      }

      const width = Math.max(640, maxX - minX);
      const height = Math.max(360, maxY - minY);
      const isMultiDisplay = minX < -50 || maxX > 2600 || minY < -50;
      return { minX, minY, width, height, isMultiDisplay };
    }, [instances]);

    // Fleet KPI summary
    const fleetStats = useMemo(() => {
      let totalRamMb = 0;
      let connectedCount = 0;
      let attentionCount = 0;
      for (const m of mergedInstances) {
        totalRamMb += m.inst.memoryMb;
        if (m.effectiveStatus === "Connected") connectedCount += 1;
        if (
          m.effectiveStatus === "Disconnected" ||
          m.effectiveStatus === "Crashed" ||
          m.effectiveStatus === "MaxRetries"
        ) {
          attentionCount += 1;
        }
      }
      for (const o of offlineSessions) {
        if (
          o.effectiveStatus === "Disconnected" ||
          o.effectiveStatus === "Crashed" ||
          o.effectiveStatus === "MaxRetries"
        ) {
          attentionCount += 1;
        }
      }
      return {
        totalRamMb,
        connectedCount,
        attentionCount,
        watchedCount: watchdog?.sessions.length ?? 0,
      };
    }, [mergedInstances, offlineSessions, watchdog?.sessions.length]);

    const recentLogs = useMemo(() => watchdog?.logs.slice(0, 60) ?? [], [watchdog?.logs]);

    const handleRefreshClick = useCallback(async () => {
      setRefreshing(true);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
      }
    }, [onRefresh]);

    const handleToggleWatchdogSwitch = useCallback(async () => {
      if (togglingWatchdog) return;
      setTogglingWatchdog(true);
      try {
        await onToggleWatchdog(!watchdogEnabled);
      } catch (err) {
        onToast("error", "Watchdog toggle failed", String(err));
      } finally {
        setTogglingWatchdog(false);
      }
    }, [onToggleWatchdog, onToast, togglingWatchdog, watchdogEnabled]);

    const handleFocusInstance = useCallback(
      (hwnd: number) => {
        if (!hwnd) return;
        api
          .focusInstanceWindow(hwnd)
          .catch((e) => onToast("error", "Focus failed", String(e)));
      },
      [onToast]
    );

    const handleKillInstance = useCallback(
      async (pid: number) => {
        try {
          await api.killInstanceProcess(pid);
          await onRefresh();
          onToast("info", `Closed PID ${pid}`);
        } catch (err) {
          onToast("error", `Failed to close PID ${pid}`, String(err));
        }
      },
      [onRefresh, onToast]
    );

    const handlePauseToggle = useCallback(
      async (accountId: string, paused: boolean) => {
        try {
          const snap = await api.setWatchdogSessionPaused(accountId, paused);
          onWatchdogUpdated(snap);
        } catch (err) {
          onToast("error", "Watchdog action failed", String(err));
        }
      },
      [onToast, onWatchdogUpdated]
    );

    const handleUnwatch = useCallback(
      async (accountId: string) => {
        try {
          const snap = await api.unwatchSession(accountId);
          onWatchdogUpdated(snap);
        } catch (err) {
          onToast("error", "Unwatch failed", String(err));
        }
      },
      [onToast, onWatchdogUpdated]
    );

    const handleClearAllWatched = useCallback(async () => {
      try {
        const snap = await api.clearWatchdogSessions();
        onWatchdogUpdated(snap);
        onToast("info", "Cleared Watched Sessions");
      } catch (err) {
        onToast("error", "Clear watched failed", String(err));
      }
    }, [onToast, onWatchdogUpdated]);

    const handleForceRejoin = useCallback(
      async (accountId: string, username: string) => {
        setBusy(true);
        setRejoiningAccountId(accountId);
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
          setRejoiningAccountId(null);
          setBusy(false);
        }
      },
      [onToast, onWatchdogUpdated]
    );

    const handleTile = useCallback(
      async (cols?: number) => {
        setHoverGrid(null);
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
      },
      [onRefresh, onToast]
    );

    const handleSavePositions = useCallback(async () => {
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
    }, [onToast]);

    const handleKillAllClick = useCallback(async () => {
      if (instances.length === 0 || busy) return;
      if (!killAllArmed) {
        setKillAllArmed(true);
        return;
      }
      setKillAllArmed(false);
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
    }, [busy, instances.length, killAllArmed, onRefresh, onToast]);

    const toggleConsole = useCallback(() => {
      setConsoleOpen((prev) => !prev);
    }, []);

    const tileDisabled = busy || instances.length === 0;

    return (
      <div className="space-y-5">
        {/* Studio Header with Live Watchdog Switch & Global Tile Hotkey */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                Live Instances & Monitor HUD
              </h1>
              <span className="accent-badge text-[11px] font-mono px-2.5 py-0.5 rounded-full">
                {instances.length} live
              </span>
            </div>
            <p className="text-sm text-zinc-400 mt-0.5">
              Interactive spatial minimap, instant window grid tiling, and unified crash/disconnect auto-recovery.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Live Watchdog Arm / Pause Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={watchdogEnabled}
              disabled={togglingWatchdog}
              onClick={handleToggleWatchdogSwitch}
              className={`rounded-xl px-3 py-2 text-xs font-medium border flex items-center gap-2.5 transition-colors disabled:opacity-60 ${
                watchdogEnabled
                  ? "bg-emerald-500/15 border-emerald-400/30 text-emerald-200 hover:bg-emerald-500/20"
                  : "bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]"
              }`}
              title={
                watchdogEnabled
                  ? "Click to pause automatic crash/disconnect recovery"
                  : "Click to arm automatic crash/disconnect recovery"
              }
            >
              {watchdogEnabled ? (
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              ) : (
                <ShieldOff className="w-4 h-4 text-zinc-500" />
              )}
              <span>{watchdogEnabled ? "Watchdog Armed" : "Watchdog Paused"}</span>
              <span
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  watchdogEnabled ? "bg-emerald-500/80" : "bg-zinc-700"
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    watchdogEnabled ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>

            {/* Active Global Tile Hotkey Badge */}
            {tileHotkey && (
              <span
                className={`rounded-xl px-2.5 py-2 text-[11px] font-mono inline-flex items-center gap-1.5 ${
                  tileHotkey === "Disabled"
                    ? "bg-white/[0.04] text-zinc-400 border border-white/10"
                    : "accent-badge"
                }`}
                title="Global keyboard shortcut to auto-tile Roblox windows from anywhere"
              >
                <Keyboard className="w-3.5 h-3.5" />
                {tileHotkey === "Disabled" ? "Hotkey Off" : tileHotkey}
              </span>
            )}

            {/* Manual Scan Refresh */}
            <button
              type="button"
              onClick={handleRefreshClick}
              disabled={refreshing}
              className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Scan Now
            </button>
          </div>
        </div>

        {/* Interactive 16:9 Virtual Monitor Minimap + Window Grid Action Bar */}
        <div className="glass-panel rounded-2xl p-4 space-y-4">
          {/* Window Grid Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleTile(undefined)}
                onMouseEnter={() => instances.length > 0 && setHoverGrid("auto")}
                onMouseLeave={() => setHoverGrid(null)}
                onFocus={() => instances.length > 0 && setHoverGrid("auto")}
                onBlur={() => setHoverGrid(null)}
                disabled={tileDisabled}
                className="btn-primary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                Auto Grid
              </button>
              <button
                type="button"
                onClick={() => handleTile(2)}
                onMouseEnter={() => instances.length > 0 && setHoverGrid(2)}
                onMouseLeave={() => setHoverGrid(null)}
                onFocus={() => instances.length > 0 && setHoverGrid(2)}
                onBlur={() => setHoverGrid(null)}
                disabled={tileDisabled}
                className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                <Columns2 className="w-3.5 h-3.5 text-accent" />
                2 Col
              </button>
              <button
                type="button"
                onClick={() => handleTile(3)}
                onMouseEnter={() => instances.length > 0 && setHoverGrid(3)}
                onMouseLeave={() => setHoverGrid(null)}
                onFocus={() => instances.length > 0 && setHoverGrid(3)}
                onBlur={() => setHoverGrid(null)}
                disabled={tileDisabled}
                className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                <Columns3 className="w-3.5 h-3.5 text-accent" />
                3 Col
              </button>
              <button
                type="button"
                onClick={() => handleTile(4)}
                onMouseEnter={() => instances.length > 0 && setHoverGrid(4)}
                onMouseLeave={() => setHoverGrid(null)}
                onFocus={() => instances.length > 0 && setHoverGrid(4)}
                onBlur={() => setHoverGrid(null)}
                disabled={tileDisabled}
                className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                <Columns4 className="w-3.5 h-3.5 text-accent" />
                4 Col
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSavePositions}
                disabled={tileDisabled}
                className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              >
                <Save className="w-3.5 h-3.5 text-sky-300" />
                Save Positions
              </button>

              {/* 2-Click Arm-to-Confirm Kill All */}
              <button
                type="button"
                onClick={handleKillAllClick}
                disabled={tileDisabled}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold border flex items-center gap-1.5 transition-all disabled:opacity-40 ${
                  killAllArmed
                    ? "bg-rose-500/30 hover:bg-rose-500/40 text-rose-100 border-rose-400/70 shadow-sm"
                    : "bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/25"
                }`}
                title={
                  killAllArmed
                    ? "Click again within 4s to terminate all Roblox processes"
                    : "Click once to arm termination of all Roblox processes"
                }
              >
                {killAllArmed ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 animate-pulse" />
                    Confirm Kill All?
                  </>
                ) : (
                  <>
                    <Skull className="w-3.5 h-3.5" />
                    Kill All ({instances.length})
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 12-Col Bento Split: 16:9 Minimap + Spatial Telemetry Deck */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-8">
              <MonitorMinimap
                items={mergedInstances}
                bounds={virtualBounds}
                hoverGrid={hoverGrid}
                hoveredPid={hoveredPid}
                onHoverPid={setHoveredPid}
                onFocus={handleFocusInstance}
              />
            </div>

            <div className="lg:col-span-4 space-y-3">
              {/* Compact Fleet KPI Bento Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                  <div className="text-[10.5px] text-zinc-500">Active Windows</div>
                  <div className="text-lg font-semibold font-mono text-white mt-0.5">
                    {instances.length}
                  </div>
                </div>
                <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                  <div className="text-[10.5px] text-zinc-500">Total Working Set</div>
                  <div className="text-lg font-semibold font-mono text-white mt-0.5">
                    {fleetStats.totalRamMb} MB
                  </div>
                </div>
                <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                  <div className="text-[10.5px] text-zinc-500">Watched / Connected</div>
                  <div className="text-lg font-semibold font-mono text-emerald-300 mt-0.5">
                    {fleetStats.connectedCount} / {fleetStats.watchedCount}
                  </div>
                </div>
                <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                  <div className="text-[10.5px] text-zinc-500">Needs Attention</div>
                  <div
                    className={`text-lg font-semibold font-mono mt-0.5 ${
                      fleetStats.attentionCount > 0 ? "text-amber-300" : "text-zinc-400"
                    }`}
                  >
                    {fleetStats.attentionCount}
                  </div>
                </div>
              </div>

              {/* Spatial HUD Legend & Quick Tip */}
              <div className="rounded-xl bg-black/30 border border-white/[0.06] p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-zinc-300 flex items-center justify-between">
                  <span>Spatial HUD Guide</span>
                  <span className="text-[10px] font-mono text-zinc-500">16:9 Live Map</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Hover any grid preset above to preview exact window snap cells. Click any glass tile inside the monitor frame to focus that Roblox client immediately.
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 border-t border-white/[0.05] text-[10.5px] text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    Connected
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-400" />
                    Starting
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    Disconnected
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-400" />
                    Crashed
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-zinc-500" />
                    Unwatched
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Unified Live Instance + Watchdog Cards */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MonitorPlay className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-semibold text-white">
                Unified Live Clients & Watchdog
              </h2>
              <span className="text-[11px] font-mono text-zinc-500">
                ({mergedInstances.length})
              </span>
            </div>
            {mergedInstances.length > 0 && (
              <span className="text-[11px] text-zinc-500">
                Hover a card to highlight its position on the monitor map
              </span>
            )}
          </div>

          {mergedInstances.length === 0 ? (
            <div className="glass-panel rounded-2xl py-11 text-center space-y-2">
              <MonitorPlay className="w-8 h-8 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">No Active Roblox Clients</div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Launch accounts from Dashboard, Accounts, Server Browser, or Launch Squads to monitor windows and Watchdog recovery live here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {mergedInstances.map((item) => (
                <UnifiedInstanceCard
                  key={item.inst.pid}
                  item={item}
                  isHighlighted={hoveredPid === item.inst.pid}
                  rejoining={
                    item.session !== null && rejoiningAccountId === item.session.accountId
                  }
                  busy={busy}
                  watchdogEnabled={watchdogEnabled}
                  onHoverPid={setHoveredPid}
                  onFocus={handleFocusInstance}
                  onKill={handleKillInstance}
                  onPauseToggle={handlePauseToggle}
                  onForceRejoin={handleForceRejoin}
                  onUnwatch={handleUnwatch}
                />
              ))}
            </div>
          )}
        </div>

        {/* Watched Offline / Pending Sessions */}
        {offlineSessions.length > 0 && (
          <div className="glass-panel rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-300" />
                <div>
                  <div className="text-sm font-semibold text-white flex items-center gap-2">
                    <span>Watched Offline / Pending Sessions</span>
                    <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25">
                      {offlineSessions.length}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Tracked Watchdog sessions currently starting, relaunching, crashed, or without a visible window.
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleClearAllWatched}
                className="btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5 text-zinc-400" />
                Clear All ({fleetStats.watchedCount})
              </button>
            </div>

            <div className="space-y-2">
              {offlineSessions.map((item) => (
                <OfflineSessionRow
                  key={item.session.accountId}
                  item={item}
                  busy={busy}
                  rejoining={rejoiningAccountId === item.session.accountId}
                  onPauseToggle={handlePauseToggle}
                  onForceRejoin={handleForceRejoin}
                  onUnwatch={handleUnwatch}
                />
              ))}
            </div>
          </div>
        )}

        {/* Collapsible Watchdog Activity Console */}
        <WatchdogActivityConsole
          logs={recentLogs}
          open={consoleOpen}
          onToggle={toggleConsole}
          totalWatchedCount={fleetStats.watchedCount}
          onClearAllWatched={handleClearAllWatched}
        />
      </div>
    );
  }
);
