import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  Search,
  UserPlus,
  Download,
  RefreshCw,
  Play,
  Trash2,
  LayoutGrid,
  List,
  CheckSquare,
  Square,
  SlidersHorizontal,
  ShieldAlert,
  Gamepad2,
  Circle,
  Globe,
  Crosshair,
  Pencil,
  Layers,
  AlertTriangle,
  ArrowUpDown,
  Rows3,
  Rows4,
  X,
  Link2,
  UserCheck,
  Save,
} from "lucide-react";
import { api } from "../api";
import type { AccountView, LaunchSquad, RunningInstance } from "../types";
import { AccountInspector } from "./AccountInspector";
import { RobuxSvg } from "./ObsidianIcons";

type SortKey = "username" | "robux" | "status" | "lastUse";
type DensityMode = "comfortable" | "compact";

interface Props {
  accounts: AccountView[];
  instances: RunningInstance[];
  selectedIds: string[];
  inspectingAccount: AccountView | null;
  placeId: string;
  vipLink: string;
  followUser: string;
  onToggleSelect: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onInspect: (account: AccountView) => void;
  onCloseInspector: () => void;
  onAccountUpdated: () => Promise<void>;
  onOpenBrowser: (account: AccountView) => Promise<void>;
  onLaunchSelected: (ids?: string[]) => Promise<void>;
  onRefreshHealth: (ids?: string[]) => Promise<void>;
  onDeleteSelected: (ids: string[]) => Promise<void>;
  onOpenAddModal: (tab: "login" | "cookie" | "ram") => void;
  onChangePlaceId: (v: string) => void;
  onChangeVipLink: (v: string) => void;
  onSquadsChanged: (squads: LaunchSquad[]) => void;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
  launching: boolean;
}

function extractPlaceId(input: string): string {
  const match = input.match(/roblox\.com\/games\/(\d+)/i);
  if (match) return match[1];
  return input;
}

function readStoredDensity(): DensityMode {
  try {
    return localStorage.getItem("obsidian_accounts_density") === "compact"
      ? "compact"
      : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function presenceBadge(acc: AccountView, isRunningLocal: boolean) {
  if (isRunningLocal) {
    return {
      label: "Running Locally",
      dot: "bg-emerald-400 shadow-[0_0_8px_#34d399]",
      pill: "bg-emerald-500/15 text-emerald-300 border-emerald-400/25",
    };
  }
  const t = acc.presence?.presenceType ?? 0;
  if (t === 2) {
    return {
      label: acc.presence?.lastLocation || "In Game",
      dot: "bg-emerald-400",
      pill: "bg-emerald-500/12 text-emerald-300 border-emerald-400/20",
    };
  }
  if (t === 1) {
    return {
      label: "Online",
      dot: "bg-sky-400",
      pill: "bg-sky-500/12 text-sky-300 border-sky-400/20",
    };
  }
  if (t === 3) {
    return {
      label: "In Studio",
      dot: "bg-accent-gradient",
      pill: "accent-badge",
    };
  }
  return {
    label: "Offline",
    dot: "bg-zinc-600",
    pill: "bg-white/[0.04] text-zinc-400 border-white/[0.07]",
  };
}

function statusRank(acc: AccountView, isRunningLocal: boolean): number {
  if (isRunningLocal) return 4;
  const t = acc.presence?.presenceType ?? 0;
  if (t === 2) return 3;
  if (t === 1) return 2;
  if (t === 3) return 1;
  return 0;
}

interface AccountItemProps {
  acc: AccountView;
  selected: boolean;
  inspected: boolean;
  running: boolean;
  launching: boolean;
  density: DensityMode;
  onToggleSelect: (id: string) => void;
  onOpenBrowser: (acc: AccountView) => Promise<void>;
  onInspect: (acc: AccountView) => void;
  onLaunchSingle: (id: string) => void;
}

const AccountCard = React.memo<AccountItemProps>(
  ({
    acc,
    selected,
    inspected,
    running,
    launching,
    density,
    onToggleSelect,
    onOpenBrowser,
    onInspect,
    onLaunchSingle,
  }) => {
    const badge = presenceBadge(acc, running);
    const compact = density === "compact";

    return (
      <div
        onClick={() => onToggleSelect(acc.id)}
        className={`rounded-2xl cursor-pointer select-none transition-all ${
          compact ? "p-3" : "p-4"
        } ${selected ? "glass-card-selected" : "glass-card"} ${
          inspected ? "ring-accent border-accent" : ""
        }`}
      >
        <div className={`flex items-start ${compact ? "gap-2.5" : "gap-3.5"}`}>
          {/* Avatar + live status ring */}
          <div className="relative shrink-0">
            {acc.avatarUrl ? (
              <img
                src={acc.avatarUrl}
                alt={acc.username}
                loading="lazy"
                decoding="async"
                className={`${
                  compact ? "w-10 h-10 rounded-xl" : "w-12 h-12 rounded-2xl"
                } object-cover bg-zinc-900 border border-white/10`}
              />
            ) : (
              <div
                className={`${
                  compact ? "w-10 h-10 rounded-xl text-xs" : "w-12 h-12 rounded-2xl text-sm"
                } bg-accent-soft border border-accent flex items-center justify-center font-bold text-accent`}
              >
                {acc.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <span
              className={`w-2.5 h-2.5 rounded-full absolute -bottom-0.5 -right-0.5 ring-2 ring-[#13131d] ${badge.dot}`}
            />
          </div>

          {/* Identity */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`font-semibold text-white truncate ${
                    compact ? "text-xs" : "text-sm"
                  }`}
                >
                  {acc.alias || acc.displayName || acc.username}
                </span>
                {!acc.valid && (
                  <span
                    title="Session expired - re-login or refresh cookie"
                    className="text-rose-400 shrink-0"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
              {inspected && (
                <span className="accent-badge px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold shrink-0">
                  Open
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-400 truncate mt-0.5">
              @{acc.username}{" "}
              <span className="text-zinc-600">|</span>{" "}
              <span className="font-mono text-[10.5px] text-zinc-500">{acc.userId}</span>
            </div>

            <div className={`flex flex-wrap items-center gap-1.5 ${compact ? "mt-1.5" : "mt-2"}`}>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${badge.pill}`}
              >
                <Gamepad2 className="w-2.5 h-2.5 shrink-0" />
                <span className="max-w-[115px] truncate">{badge.label}</span>
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] bg-white/[0.05] text-zinc-300 border border-white/[0.07]">
                {acc.group || "Default"}
              </span>
              {acc.robux !== null && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-amber-500/10 text-amber-300 border border-amber-400/20 font-mono">
                  <RobuxSvg className="w-2.5 h-2.5" />
                  {acc.robux.toLocaleString()}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div
          className={`${
            compact ? "mt-2.5 pt-2" : "mt-3.5 pt-3"
          } border-t border-white/[0.06] flex items-center justify-between gap-2`}
        >
          <div className="text-[10.5px] text-zinc-500 truncate">
            {acc.maxFps ? `FPS Cap: ${acc.maxFps}` : acc.description || "Ready"}
          </div>
          <div
            className="flex items-center gap-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => onOpenBrowser(acc)}
              className="btn-secondary rounded-lg px-2 py-1 text-[10.5px] font-medium flex items-center gap-1"
              title="Open signed-in isolated WebView2 browser"
            >
              <Globe className="w-3 h-3 text-sky-300" />
              {!compact && <span>Web</span>}
            </button>
            <button
              type="button"
              onClick={() => onInspect(acc)}
              className={`rounded-lg px-2 py-1 text-[10.5px] font-medium flex items-center gap-1 border transition-colors ${
                inspected
                  ? "accent-tab-active"
                  : "btn-secondary"
              }`}
              title="Inspect account"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Inspect</span>
            </button>
            <button
              type="button"
              onClick={() => onLaunchSingle(acc.id)}
              disabled={launching}
              className="btn-primary rounded-lg px-2.5 py-1 text-[10.5px] font-semibold flex items-center gap-1 disabled:opacity-45"
              title="Launch this account"
            >
              <Play className="w-3 h-3 fill-current" />
              {!compact && <span>Launch</span>}
            </button>
          </div>
        </div>
      </div>
    );
  }
);

const AccountRow = React.memo<AccountItemProps>(
  ({
    acc,
    selected,
    inspected,
    running,
    launching,
    density,
    onToggleSelect,
    onOpenBrowser,
    onInspect,
    onLaunchSingle,
  }) => {
    const badge = presenceBadge(acc, running);
    const py = density === "compact" ? "py-1.5" : "py-2.5";

    return (
      <tr
        onClick={() => onToggleSelect(acc.id)}
        className={`cursor-pointer transition-colors ${
          selected
            ? "bg-accent-soft"
            : inspected
            ? "bg-white/[0.045]"
            : "hover:bg-white/[0.025]"
        }`}
      >
        <td className={`${py} px-3.5`}>
          {selected ? (
            <CheckSquare className="w-4 h-4 text-accent" />
          ) : (
            <Square className="w-4 h-4 text-zinc-600" />
          )}
        </td>
        <td className={`${py} px-3`}>
          <div className="flex items-center gap-2.5">
            {acc.avatarUrl ? (
              <img
                src={acc.avatarUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className={`${
                  density === "compact" ? "w-6 h-6" : "w-7 h-7"
                } rounded-lg object-cover bg-zinc-900`}
              />
            ) : (
              <div
                className={`${
                  density === "compact" ? "w-6 h-6" : "w-7 h-7"
                } rounded-lg bg-accent-soft border border-accent flex items-center justify-center text-[10px] font-bold text-accent`}
              >
                {acc.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="font-medium text-white flex items-center gap-1.5 truncate">
                <span className="truncate">{acc.alias || acc.username}</span>
                {inspected && (
                  <span className="accent-badge px-1.5 py-0.5 rounded text-[9.5px]">Open</span>
                )}
              </div>
              <div className="text-[10.5px] text-zinc-500 font-mono truncate">
                @{acc.username} | {acc.userId}
              </div>
            </div>
          </div>
        </td>
        <td className={`${py} px-3 text-zinc-300`}>{acc.group || "Default"}</td>
        <td className={`${py} px-3`}>
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] border ${badge.pill}`}
          >
            <Circle className="w-1.5 h-1.5 fill-current" />
            <span className="max-w-[120px] truncate">{badge.label}</span>
          </span>
        </td>
        <td className={`${py} px-3 font-mono text-amber-300`}>
          {acc.robux !== null ? acc.robux.toLocaleString() : "-"}
        </td>
        <td className={`${py} px-3`}>
          {acc.valid ? (
            <span className="text-emerald-400 font-medium">Valid</span>
          ) : (
            <span className="text-rose-400 font-medium">Expired</span>
          )}
        </td>
        <td
          className={`${py} px-3.5 text-right whitespace-nowrap space-x-1`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onOpenBrowser(acc)}
            className="btn-secondary rounded-lg px-2 py-1 text-[10.5px]"
            title="Open isolated browser"
          >
            Web
          </button>
          <button
            type="button"
            onClick={() => onInspect(acc)}
            className={`rounded-lg px-2 py-1 text-[10.5px] border ${
              inspected ? "accent-tab-active" : "btn-secondary"
            }`}
          >
            Inspect
          </button>
          <button
            type="button"
            onClick={() => onLaunchSingle(acc.id)}
            disabled={launching}
            className="btn-primary rounded-lg px-2.5 py-1 text-[10.5px] disabled:opacity-45"
          >
            Launch
          </button>
        </td>
      </tr>
    );
  }
);

export const AccountsView: React.FC<Props> = React.memo(({
  accounts,
  instances,
  selectedIds,
  inspectingAccount,
  placeId,
  vipLink,
  followUser,
  onToggleSelect,
  onSelectAll,
  onInspect,
  onCloseInspector,
  onAccountUpdated,
  onOpenBrowser,
  onLaunchSelected,
  onRefreshHealth,
  onDeleteSelected,
  onOpenAddModal,
  onChangePlaceId,
  onChangeVipLink,
  onSquadsChanged,
  onToast,
  launching,
}) => {
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"all" | "valid" | "expired" | "ingame">("all");
  const [sortBy, setSortBy] = useState<SortKey>("username");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [density, setDensity] = useState<DensityMode>(readStoredDensity);
  const [checking, setChecking] = useState(false);

  // Sticky Armed-Target inline popovers
  const [editingTarget, setEditingTarget] = useState(false);
  const [savingSquadOpen, setSavingSquadOpen] = useState(false);
  const [squadName, setSquadName] = useState("");
  const [squadAutoTile, setSquadAutoTile] = useState(true);
  const [squadWatchdog, setSquadWatchdog] = useState(true);
  const [savingSquad, setSavingSquad] = useState(false);

  // 2-click arm-to-confirm bulk remove state
  const [confirmRemoveArmed, setConfirmRemoveArmed] = useState(false);

  useEffect(() => {
    setConfirmRemoveArmed(false);
  }, [selectedIds]);

  useEffect(() => {
    if (!confirmRemoveArmed) return;
    const timer = window.setTimeout(() => setConfirmRemoveArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmRemoveArmed]);

  const handleToggleDensity = useCallback(() => {
    setDensity((prev) => {
      const next: DensityMode = prev === "comfortable" ? "compact" : "comfortable";
      try {
        localStorage.setItem("obsidian_accounts_density", next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const runningAccountIds = useMemo(
    () => new Set(instances.map((i) => i.accountId).filter((id): id is string => Boolean(id))),
    [instances]
  );

  // Single-pass group counts for clickable group filter pills
  const groupStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of accounts) {
      const g = a.group || "Default";
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => ({ name, count }));
  }, [accounts]);

  // Reset groupFilter if active group was removed
  useEffect(() => {
    if (groupFilter !== "ALL" && !groupStats.some((g) => g.name === groupFilter)) {
      setGroupFilter("ALL");
    }
  }, [groupFilter, groupStats]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = accounts.filter((a) => {
      if (groupFilter !== "ALL" && (a.group || "Default") !== groupFilter) return false;
      if (statusFilter === "valid" && !a.valid) return false;
      if (statusFilter === "expired" && a.valid) return false;
      if (
        statusFilter === "ingame" &&
        a.presence?.presenceType !== 2 &&
        !runningAccountIds.has(a.id)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        a.username.toLowerCase().includes(q) ||
        (a.displayName ?? "").toLowerCase().includes(q) ||
        a.alias.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        String(a.userId).includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "robux") {
        const ra = a.robux ?? -1;
        const rb = b.robux ?? -1;
        if (rb !== ra) return rb - ra;
      } else if (sortBy === "status") {
        const sa = statusRank(a, runningAccountIds.has(a.id));
        const sb = statusRank(b, runningAccountIds.has(b.id));
        if (sb !== sa) return sb - sa;
      } else if (sortBy === "lastUse") {
        const ta = a.lastUse ? Date.parse(a.lastUse) || 0 : 0;
        const tb = b.lastUse ? Date.parse(b.lastUse) || 0 : 0;
        if (tb !== ta) return tb - ta;
      }
      return (a.alias || a.username).localeCompare(b.alias || b.username, undefined, {
        sensitivity: "base",
      });
    });
    return sorted;
  }, [accounts, groupFilter, statusFilter, deferredSearch, runningAccountIds, sortBy]);

  const allFilteredSelected = useMemo(
    () => filtered.length > 0 && filtered.every((a) => selectedSet.has(a.id)),
    [filtered, selectedSet]
  );

  // Armed target summary
  const armedTarget = useMemo(() => {
    const cleanVip = vipLink.trim();
    const cleanPlace = placeId.trim();
    const cleanFollow = followUser.trim();
    if (cleanVip) {
      return {
        ready: true,
        kind: "vip" as const,
        label: "VIP Link",
        detail: cleanVip.length > 36 ? `${cleanVip.slice(0, 36)}...` : cleanVip,
      };
    }
    if (cleanPlace) {
      return {
        ready: true,
        kind: "place" as const,
        label: `Place #${cleanPlace}`,
        detail: "Direct Place ID launch",
      };
    }
    if (cleanFollow) {
      return {
        ready: true,
        kind: "follow" as const,
        label: `Follow @${cleanFollow}`,
        detail: "Join player session",
      };
    }
    return {
      ready: false,
      kind: "none" as const,
      label: "No Target Armed",
      detail: "Set a Place ID or VIP link to launch",
    };
  }, [placeId, vipLink, followUser]);

  const launchCount = selectedIds.length > 0 ? selectedIds.length : accounts.length > 0 ? 1 : 0;

  const squadCandidateIds = useMemo(
    () => (selectedIds.length > 0 ? selectedIds : filtered.map((a) => a.id)),
    [selectedIds, filtered]
  );

  // Prev / Next stepping list for Docked Inspector
  const stepSource = useMemo(() => {
    if (!inspectingAccount) return filtered;
    return filtered.some((a) => a.id === inspectingAccount.id) ? filtered : accounts;
  }, [filtered, accounts, inspectingAccount]);

  const inspectedStepIndex = useMemo(
    () => (inspectingAccount ? stepSource.findIndex((a) => a.id === inspectingAccount.id) : -1),
    [stepSource, inspectingAccount]
  );

  const handleStepAccount = useCallback(
    (dir: -1 | 1) => {
      if (stepSource.length === 0) return;
      const base = inspectedStepIndex >= 0 ? inspectedStepIndex : 0;
      const nextIdx = (base + dir + stepSource.length) % stepSource.length;
      onInspect(stepSource[nextIdx]);
    },
    [stepSource, inspectedStepIndex, onInspect]
  );

  const accountIndexLabel = useMemo(() => {
    if (inspectedStepIndex < 0 || stepSource.length === 0) return undefined;
    return `${inspectedStepIndex + 1} / ${stepSource.length}`;
  }, [inspectedStepIndex, stepSource.length]);

  const handleLaunchSingle = useCallback(
    (id: string) => {
      onLaunchSelected([id]);
    },
    [onLaunchSelected]
  );

  const handleLaunchArmed = useCallback(() => {
    if (!armedTarget.ready) {
      setEditingTarget(true);
      setSavingSquadOpen(false);
      onToast("info", "No launch target armed", "Enter a Place ID or VIP link in the target bar.");
      return;
    }
    onLaunchSelected(selectedIds.length > 0 ? selectedIds : undefined);
  }, [armedTarget.ready, onLaunchSelected, selectedIds, onToast]);

  const handleHealthCheck = async () => {
    setChecking(true);
    try {
      await onRefreshHealth(selectedIds.length > 0 ? selectedIds : undefined);
    } finally {
      setChecking(false);
    }
  };

  const handleOpenSaveSquad = () => {
    if (squadCandidateIds.length === 0) {
      onToast("error", "No accounts to save", "Add or select accounts first.");
      return;
    }
    setSavingSquadOpen((prev) => {
      const next = !prev;
      if (next) {
        setEditingTarget(false);
        const defaultName =
          groupFilter !== "ALL"
            ? `${groupFilter} Squad`
            : placeId.trim()
            ? `Place #${placeId.trim()} Squad`
            : vipLink.trim()
            ? "VIP Server Squad"
            : `Squad (${squadCandidateIds.length})`;
        setSquadName((cur) => cur || defaultName);
      }
      return next;
    });
  };

  const handleSaveAsSquad = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = squadName.trim();
    if (!cleanName) {
      onToast("error", "Squad name required");
      return;
    }
    if (squadCandidateIds.length === 0) {
      onToast("error", "Select at least one account");
      return;
    }
    setSavingSquad(true);
    try {
      const parsedPlace = parseInt(placeId.trim(), 10);
      const payload: LaunchSquad = {
        id: "",
        name: cleanName,
        description: "",
        accountIds: squadCandidateIds,
        placeId: !Number.isNaN(parsedPlace) && parsedPlace > 0 ? parsedPlace : null,
        jobId: null,
        vipLink: vipLink.trim() || null,
        followUsername: followUser.trim() || null,
        shuffleServer: false,
        shuffleLowest: false,
        autoTile: squadAutoTile,
        tileColumns: null,
        overrideFps: null,
        enableWatchdog: squadWatchdog,
        lastLaunched: null,
      };
      const updated = await api.saveSquad(payload);
      onSquadsChanged(updated);
      setSavingSquadOpen(false);
      setSquadName("");
      onToast(
        "success",
        "Launch Squad Saved",
        `"${payload.name}" (${payload.accountIds.length} account(s))`
      );
    } catch (err) {
      onToast("error", "Failed to save squad", String(err));
    } finally {
      setSavingSquad(false);
    }
  };

  const handleRemoveClick = async () => {
    if (!confirmRemoveArmed) {
      setConfirmRemoveArmed(true);
      return;
    }
    setConfirmRemoveArmed(false);
    await onDeleteSelected(selectedIds);
  };

  const cardGridClass = inspectingAccount
    ? density === "compact"
      ? "grid grid-cols-1 md:grid-cols-2 gap-3"
      : "grid grid-cols-1 lg:grid-cols-2 gap-3.5"
    : density === "compact"
    ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3"
    : "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4";

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Accounts Vault</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            {accounts.length} encrypted account(s) | {runningAccountIds.size} running locally | Click cards to multi-select, Inspect to edit in split-pane.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenAddModal("ram")}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-accent" />
            Import RAM
          </button>
          <button
            type="button"
            onClick={handleHealthCheck}
            disabled={checking || accounts.length === 0}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
            {selectedIds.length > 0 ? `Check Selected (${selectedIds.length})` : "Check All Health"}
          </button>
          <button
            type="button"
            onClick={() => onOpenAddModal("login")}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Account
          </button>
        </div>
      </div>

      {/* Sticky Armed-Target Command Bar */}
      <div className="sticky top-0 z-20 glass-panel rounded-2xl p-3 space-y-2.5 border border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Armed Target Indicator + Inline Edit trigger */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                setEditingTarget((prev) => !prev);
                setSavingSquadOpen(false);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-2 border transition-colors ${
                armedTarget.ready
                  ? armedTarget.kind === "follow"
                    ? "bg-sky-500/12 border-sky-400/30 text-sky-200 hover:bg-sky-500/20"
                    : "accent-badge hover:brightness-110"
                  : "bg-amber-500/12 border-amber-400/30 text-amber-200 hover:bg-amber-500/20"
              }`}
              title="Click to quick-edit Place ID or VIP Link"
            >
              {armedTarget.kind === "vip" ? (
                <Link2 className="w-3.5 h-3.5 shrink-0" />
              ) : armedTarget.kind === "follow" ? (
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
              ) : armedTarget.ready ? (
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="font-mono font-semibold">{armedTarget.label}</span>
              <Pencil className="w-3 h-3 opacity-75" />
            </button>

            <span className="text-[11px] text-zinc-400 hidden sm:inline truncate max-w-[240px]">
              {armedTarget.detail}
            </span>

            {selectedIds.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent-soft border border-accent text-[11px] font-medium text-white">
                <span>{selectedIds.length} selected</span>
                <button
                  type="button"
                  onClick={() => onSelectAll([])}
                  className="text-zinc-300 hover:text-white"
                  title="Clear selection"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>

          {/* Right Action Cluster: Launch, Save as Squad, 2-Click Bulk Remove */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenSaveSquad}
              disabled={accounts.length === 0}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 border transition-colors disabled:opacity-45 ${
                savingSquadOpen ? "accent-tab-active" : "btn-secondary"
              }`}
              title="Save current selection and armed target as a 1-click Launch Squad"
            >
              <Layers className="w-3.5 h-3.5 text-accent" />
              Save as Squad
            </button>

            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={handleRemoveClick}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                  confirmRemoveArmed
                    ? "bg-rose-500/30 hover:bg-rose-500/40 text-rose-100 border-rose-400/60"
                    : "bg-rose-500/12 hover:bg-rose-500/22 text-rose-300 border-rose-500/25"
                }`}
                title={
                  confirmRemoveArmed
                    ? "Click again within 4 seconds to permanently remove selected accounts"
                    : "Arm bulk removal (requires confirmation click)"
                }
              >
                <Trash2 className="w-3.5 h-3.5" />
                {confirmRemoveArmed
                  ? `Confirm Remove (${selectedIds.length})?`
                  : `Remove (${selectedIds.length})`}
              </button>
            )}

            <button
              type="button"
              onClick={handleLaunchArmed}
              disabled={launching || accounts.length === 0}
              className="btn-primary rounded-xl px-4 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {launching
                ? "Launching..."
                : selectedIds.length > 0
                ? `Launch ${selectedIds.length} Account(s)`
                : launchCount > 0
                ? "Launch Default (1)"
                : "Launch"}
            </button>
          </div>
        </div>

        {/* Inline Quick-Edit Target Row */}
        {editingTarget && (
          <div className="pt-2.5 border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-4">
              <label className="block text-[10.5px] text-zinc-400 mb-1">
                Place ID (or paste game URL)
              </label>
              <input
                value={placeId}
                onChange={(e) => onChangePlaceId(extractPlaceId(e.target.value))}
                placeholder="e.g. 2753915549"
                className="obsidian-input w-full rounded-xl px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="md:col-span-6">
              <label className="block text-[10.5px] text-zinc-400 mb-1">
                VIP / Private Server Share Link
              </label>
              <input
                value={vipLink}
                onChange={(e) => onChangeVipLink(e.target.value)}
                placeholder="https://www.roblox.com/share?code=..."
                className="obsidian-input w-full rounded-xl px-3 py-1.5 text-xs"
              />
            </div>
            <div className="md:col-span-2 flex items-center gap-1.5">
              {(placeId || vipLink) && (
                <button
                  type="button"
                  onClick={() => {
                    onChangePlaceId("");
                    onChangeVipLink("");
                  }}
                  className="btn-secondary rounded-xl px-2.5 py-1.5 text-xs"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingTarget(false)}
                className="btn-primary flex-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* 1-Click Save as Squad Inline Popover */}
        {savingSquadOpen && (
          <form
            onSubmit={handleSaveAsSquad}
            className="pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-3"
          >
            <div className="flex-1 min-w-[200px]">
              <input
                value={squadName}
                onChange={(e) => setSquadName(e.target.value)}
                placeholder="Squad name (e.g. AFK Farm Squad)"
                className="obsidian-input w-full rounded-xl px-3 py-1.5 text-xs"
                autoFocus
                required
              />
            </div>
            <span className="text-[11px] text-zinc-400 font-mono">
              {squadCandidateIds.length} account(s){" "}
              {selectedIds.length > 0 ? "(selected)" : "(filtered)"}
            </span>
            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={squadAutoTile}
                onChange={(e) => setSquadAutoTile(e.target.checked)}
                className="accent-checkbox"
              />
              Auto-Tile
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={squadWatchdog}
                onChange={(e) => setSquadWatchdog(e.target.checked)}
                className="accent-checkbox"
              />
              Watchdog
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSavingSquadOpen(false)}
                className="btn-secondary rounded-xl px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSquad}
                className="btn-primary rounded-xl px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSquad ? "Saving..." : "Save Squad"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Clickable Group Pills + Search / Sort / Density Toolbar */}
      <div className="glass-panel rounded-2xl p-3.5 space-y-3">
        {/* Group Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setGroupFilter("ALL")}
            className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
              groupFilter === "ALL"
                ? "accent-tab-active"
                : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.07]"
            }`}
          >
            All <span className="font-mono opacity-80 ml-1">({accounts.length})</span>
          </button>
          {groupStats.map((g) => (
            <button
              key={g.name}
              type="button"
              onClick={() => setGroupFilter(g.name)}
              className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                groupFilter === g.name
                  ? "accent-tab-active"
                  : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.07]"
              }`}
            >
              {g.name} <span className="font-mono opacity-80 ml-1">({g.count})</span>
            </button>
          ))}
        </div>

        {/* Search, Status, Sort, Selection, Density & View Mode */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username, alias, UserID, group, tag..."
              className="obsidian-input w-full rounded-xl pl-8 pr-8 py-2 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="obsidian-input rounded-xl px-3 py-2 text-xs"
          >
            <option value="all" className="bg-[#12121b]">All Statuses</option>
            <option value="valid" className="bg-[#12121b]">Healthy Cookies</option>
            <option value="expired" className="bg-[#12121b]">Expired / Invalid</option>
            <option value="ingame" className="bg-[#12121b]">In-Game / Running</option>
          </select>

          <div className="relative flex items-center">
            <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="obsidian-input rounded-xl pl-8 pr-3 py-2 text-xs"
              title="Sort accounts"
            >
              <option value="username" className="bg-[#12121b]">Sort: Username</option>
              <option value="robux" className="bg-[#12121b]">Sort: Robux (High-Low)</option>
              <option value="status" className="bg-[#12121b]">Sort: Status / Running First</option>
              <option value="lastUse" className="bg-[#12121b]">Sort: Last Used</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() =>
              onSelectAll(allFilteredSelected ? [] : filtered.map((a) => a.id))
            }
            className="btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5"
          >
            {allFilteredSelected ? (
              <CheckSquare className="w-3.5 h-3.5 text-accent" />
            ) : (
              <Square className="w-3.5 h-3.5 text-zinc-500" />
            )}
            {allFilteredSelected ? "Clear Selection" : `Select All (${filtered.length})`}
          </button>

          {/* Density Toggle */}
          <button
            type="button"
            onClick={handleToggleDensity}
            className="btn-secondary rounded-xl px-2.5 py-2 text-xs flex items-center gap-1.5"
            title={
              density === "compact"
                ? "Switch to Comfortable density"
                : "Switch to Compact density"
            }
          >
            {density === "compact" ? (
              <>
                <Rows4 className="w-3.5 h-3.5 text-accent" />
                <span className="hidden sm:inline">Compact</span>
              </>
            ) : (
              <>
                <Rows3 className="w-3.5 h-3.5 text-zinc-400" />
                <span className="hidden sm:inline">Comfy</span>
              </>
            )}
          </button>

          {/* View Mode Toggle */}
          <div className="flex items-center p-1 rounded-xl bg-black/40 border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={`p-1.5 rounded-lg border transition-colors ${
                viewMode === "cards"
                  ? "accent-tab-active"
                  : "border-transparent text-zinc-500 hover:text-zinc-200"
              }`}
              title="Avatar Cards View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`p-1.5 rounded-lg border transition-colors ${
                viewMode === "table"
                  ? "accent-tab-active"
                  : "border-transparent text-zinc-500 hover:text-zinc-200"
              }`}
              title="Compact Table View"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content + Option B Docked Right Split-Pane Inspector */}
      <div className="flex items-start gap-5">
        <div className="flex-1 min-w-0">
          {filtered.length === 0 ? (
            <div className="glass-panel rounded-3xl p-12 text-center space-y-3">
              <div className="text-sm font-medium text-zinc-300">
                {accounts.length === 0
                  ? "Your ObsidianRBX vault is empty"
                  : "No accounts match your current filters"}
              </div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                {accounts.length === 0
                  ? "Sign in with the built-in WebView2 window, paste .ROBLOSECURITY cookies, or one-click import from legacy Roblox Account Manager."
                  : "Try clearing your search query or switching group filter."}
              </p>
              {accounts.length === 0 && (
                <div className="flex items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenAddModal("login")}
                    className="btn-primary rounded-xl px-4 py-2 text-xs font-medium"
                  >
                    Sign In with WebView2
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAddModal("ram")}
                    className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium"
                  >
                    Import Legacy RAM Vault
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === "cards" ? (
            <div className={cardGridClass}>
              {filtered.map((acc) => (
                <AccountCard
                  key={acc.id}
                  acc={acc}
                  selected={selectedSet.has(acc.id)}
                  inspected={inspectingAccount?.id === acc.id}
                  running={runningAccountIds.has(acc.id)}
                  launching={launching}
                  density={density}
                  onToggleSelect={onToggleSelect}
                  onOpenBrowser={onOpenBrowser}
                  onInspect={onInspect}
                  onLaunchSingle={handleLaunchSingle}
                />
              ))}
            </div>
          ) : (
            <div className="glass-panel rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] border-b border-white/[0.06] text-zinc-400 uppercase text-[10.5px] tracking-wider">
                  <tr>
                    <th className="py-3 px-3.5 w-10"></th>
                    <th className="py-3 px-3">Account</th>
                    <th className="py-3 px-3">Group</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Robux</th>
                    <th className="py-3 px-3">Health</th>
                    <th className="py-3 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filtered.map((acc) => (
                    <AccountRow
                      key={acc.id}
                      acc={acc}
                      selected={selectedSet.has(acc.id)}
                      inspected={inspectingAccount?.id === acc.id}
                      running={runningAccountIds.has(acc.id)}
                      launching={launching}
                      density={density}
                      onToggleSelect={onToggleSelect}
                      onOpenBrowser={onOpenBrowser}
                      onInspect={onInspect}
                      onLaunchSingle={handleLaunchSingle}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Option B Docked Split-Pane Inspector */}
        {inspectingAccount && (
          <aside className="w-[400px] xl:w-[430px] shrink-0 sticky top-[76px]">
            <AccountInspector
              mode="docked"
              account={inspectingAccount}
              onClose={onCloseInspector}
              onUpdated={onAccountUpdated}
              onToast={onToast}
              onStepAccount={stepSource.length > 1 ? handleStepAccount : undefined}
              accountIndexLabel={accountIndexLabel}
            />
          </aside>
        )}
      </div>
    </div>
  );
});
