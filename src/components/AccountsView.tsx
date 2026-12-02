import React, { useMemo, useState } from "react";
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
} from "lucide-react";
import type { AccountView, RunningInstance } from "../types";
import { RobuxSvg } from "./ObsidianIcons";

interface Props {
  accounts: AccountView[];
  instances: RunningInstance[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  onInspect: (account: AccountView) => void;
  onOpenBrowser: (account: AccountView) => Promise<void>;
  onLaunchSelected: (ids?: string[]) => Promise<void>;
  onRefreshHealth: (ids?: string[]) => Promise<void>;
  onDeleteSelected: (ids: string[]) => Promise<void>;
  onOpenAddModal: (tab: "login" | "cookie" | "ram") => void;
  launching: boolean;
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
      dot: "bg-violet-400",
      pill: "bg-violet-500/12 text-violet-300 border-violet-400/20",
    };
  }
  return {
    label: "Offline",
    dot: "bg-zinc-600",
    pill: "bg-white/[0.04] text-zinc-400 border-white/[0.07]",
  };
}

export const AccountsView: React.FC<Props> = ({
  accounts,
  instances,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  onInspect,
  onOpenBrowser,
  onLaunchSelected,
  onRefreshHealth,
  onDeleteSelected,
  onOpenAddModal,
  launching,
}) => {
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"all" | "valid" | "expired" | "ingame">("all");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [checking, setChecking] = useState(false);

  const runningAccountIds = useMemo(
    () => new Set(instances.map((i) => i.accountId).filter(Boolean)),
    [instances]
  );

  const groups = useMemo(() => {
    const set = new Set<string>();
    accounts.forEach((a) => set.add(a.group || "Default"));
    return ["ALL", ...Array.from(set).sort()];
  }, [accounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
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
  }, [accounts, groupFilter, statusFilter, search, runningAccountIds]);

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((a) => selectedIds.includes(a.id));

  const handleHealthCheck = async () => {
    setChecking(true);
    try {
      await onRefreshHealth(selectedIds.length > 0 ? selectedIds : undefined);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Accounts Vault</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            {accounts.length} encrypted account(s) • Click cards to multi-select, click Inspector to manage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onOpenAddModal("ram")}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-violet-300" />
            Import RAM
          </button>
          <button
            onClick={handleHealthCheck}
            disabled={checking || accounts.length === 0}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
            {selectedIds.length > 0 ? `Check Selected (${selectedIds.length})` : "Check All Health"}
          </button>
          <button
            onClick={() => onOpenAddModal("login")}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Account
          </button>
        </div>
      </div>

      {/* Filter & Bulk Action Toolbar */}
      <div className="glass-panel rounded-2xl p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search username, alias, UserID, group, tag..."
            className="obsidian-input w-full rounded-xl pl-9 pr-3 py-2 text-xs"
          />
        </div>

        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="obsidian-input rounded-xl px-3 py-2 text-xs"
        >
          {groups.map((g) => (
            <option key={g} value={g} className="bg-[#12121b]">
              {g === "ALL" ? "All Groups" : `Group: ${g}`}
            </option>
          ))}
        </select>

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

        <button
          onClick={() =>
            onSelectAll(allFilteredSelected ? [] : filtered.map((a) => a.id))
          }
          className="btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5"
        >
          {allFilteredSelected ? (
            <CheckSquare className="w-3.5 h-3.5 text-violet-300" />
          ) : (
            <Square className="w-3.5 h-3.5 text-zinc-500" />
          )}
          {allFilteredSelected ? "Clear Selection" : `Select All (${filtered.length})`}
        </button>

        <div className="flex items-center p-1 rounded-xl bg-black/40 border border-white/[0.06]">
          <button
            onClick={() => setViewMode("cards")}
            className={`p-1.5 rounded-lg ${
              viewMode === "cards" ? "bg-violet-600/35 text-white" : "text-zinc-500 hover:text-zinc-200"
            }`}
            title="Avatar Cards View"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setViewMode("table")}
            className={`p-1.5 rounded-lg ${
              viewMode === "table" ? "bg-violet-600/35 text-white" : "text-zinc-500 hover:text-zinc-200"
            }`}
            title="Compact Table View"
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Active Multi-Select Action Bar */}
      {selectedIds.length > 0 && (
        <div className="rounded-2xl px-4 py-3 bg-violet-600/15 border border-violet-400/30 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-violet-100">
            <strong>{selectedIds.length}</strong> account(s) selected
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onLaunchSelected(selectedIds)}
              disabled={launching}
              className="btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {launching ? "Launching..." : `Launch ${selectedIds.length} Account(s)`}
            </button>
            <button
              onClick={() => onDeleteSelected(selectedIds)}
              className="rounded-xl px-3 py-1.5 text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          </div>
        </div>
      )}

      {/* Accounts Content */}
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
                onClick={() => onOpenAddModal("login")}
                className="btn-primary rounded-xl px-4 py-2 text-xs font-medium"
              >
                Sign In with WebView2
              </button>
              <button
                onClick={() => onOpenAddModal("ram")}
                className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium"
              >
                Import Legacy RAM Vault
              </button>
            </div>
          )}
        </div>
      ) : viewMode === "cards" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((acc) => {
            const selected = selectedIds.includes(acc.id);
            const running = runningAccountIds.has(acc.id);
            const badge = presenceBadge(acc, running);
            return (
              <div
                key={acc.id}
                onClick={() => onToggleSelect(acc.id)}
                className={`rounded-2xl p-4 cursor-pointer select-none ${
                  selected ? "glass-card-selected" : "glass-card"
                }`}
              >
                <div className="flex items-start gap-3.5">
                  {/* Avatar + live status ring */}
                  <div className="relative shrink-0">
                    {acc.avatarUrl ? (
                      <img
                        src={acc.avatarUrl}
                        alt={acc.username}
                        className="w-13 h-13 rounded-2xl object-cover bg-zinc-900 border border-white/10"
                      />
                    ) : (
                      <div className="w-13 h-13 rounded-2xl bg-gradient-to-br from-violet-600/30 to-indigo-600/20 border border-white/10 flex items-center justify-center text-sm font-bold text-violet-200">
                        {acc.username.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <span
                      className={`w-3 h-3 rounded-full absolute -bottom-0.5 -right-0.5 ring-2 ring-[#13131d] ${badge.dot}`}
                    />
                  </div>

                  {/* Identity */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm text-white truncate">
                        {acc.alias || acc.displayName || acc.username}
                      </span>
                      {!acc.valid && (
                        <span
                          title="Session expired — re-login or refresh cookie"
                          className="text-rose-400 shrink-0"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-400 truncate">
                      @{acc.username} <span className="text-zinc-600">•</span>{" "}
                      <span className="font-mono text-[11px] text-zinc-500">{acc.userId}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${badge.pill}`}
                      >
                        <Gamepad2 className="w-2.5 h-2.5" />
                        <span className="max-w-[125px] truncate">{badge.label}</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] bg-white/[0.05] text-zinc-300 border border-white/[0.07]">
                        {acc.group || "Default"}
                      </span>
                      {acc.robux !== null && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] bg-amber-500/10 text-amber-300 border border-amber-400/20 font-mono">
                          <RobuxSvg className="w-3 h-3" />
                          {acc.robux.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Footer actions */}
                <div className="mt-3.5 pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
                  <div className="text-[11px] text-zinc-500 truncate">
                    {acc.maxFps ? `FPS Cap: ${acc.maxFps}` : acc.description || "Ready"}
                  </div>
                  <div
                    className="flex items-center gap-1.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => onOpenBrowser(acc)}
                      className="btn-secondary rounded-lg px-2 py-1 text-[11px] font-medium flex items-center gap-1"
                      title="Open signed-in isolated WebView2 browser"
                    >
                      <Globe className="w-3 h-3 text-sky-300" />
                      Web
                    </button>
                    <button
                      onClick={() => onInspect(acc)}
                      className="btn-secondary rounded-lg px-2.5 py-1 text-[11px] font-medium flex items-center gap-1"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      Inspect
                    </button>
                    <button
                      onClick={() => onLaunchSelected([acc.id])}
                      disabled={launching}
                      className="btn-primary rounded-lg px-2.5 py-1 text-[11px] font-medium flex items-center gap-1"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      Launch
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-white/[0.03] border-b border-white/[0.06] text-zinc-400 uppercase text-[10.5px] tracking-wider">
              <tr>
                <th className="py-3 px-4 w-10"></th>
                <th className="py-3 px-3">Account</th>
                <th className="py-3 px-3">Group</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Robux</th>
                <th className="py-3 px-3">Health</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filtered.map((acc) => {
                const selected = selectedIds.includes(acc.id);
                const badge = presenceBadge(acc, runningAccountIds.has(acc.id));
                return (
                  <tr
                    key={acc.id}
                    onClick={() => onToggleSelect(acc.id)}
                    className={`cursor-pointer transition-colors ${
                      selected ? "bg-violet-500/12" : "hover:bg-white/[0.025]"
                    }`}
                  >
                    <td className="py-2.5 px-4">
                      {selected ? (
                        <CheckSquare className="w-4 h-4 text-violet-400" />
                      ) : (
                        <Square className="w-4 h-4 text-zinc-600" />
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5">
                        {acc.avatarUrl ? (
                          <img src={acc.avatarUrl} alt="" className="w-7 h-7 rounded-lg object-cover" />
                        ) : (
                          <div className="w-7 h-7 rounded-lg bg-violet-500/20 flex items-center justify-center text-[10px] font-bold">
                            {acc.username.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="font-medium text-white">
                            {acc.alias || acc.username}
                          </div>
                          <div className="text-[11px] text-zinc-500 font-mono">
                            @{acc.username} • {acc.userId}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-zinc-300">{acc.group}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] border ${badge.pill}`}
                      >
                        <Circle className="w-1.5 h-1.5 fill-current" />
                        {badge.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-amber-300">
                      {acc.robux !== null ? acc.robux.toLocaleString() : "—"}
                    </td>
                    <td className="py-2.5 px-3">
                      {acc.valid ? (
                        <span className="text-emerald-400 font-medium">Valid</span>
                      ) : (
                        <span className="text-rose-400 font-medium">Expired</span>
                      )}
                    </td>
                    <td
                      className="py-2.5 px-4 text-right space-x-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => onOpenBrowser(acc)}
                        className="btn-secondary rounded-lg px-2 py-1 text-[11px]"
                        title="Open isolated browser"
                      >
                        Web
                      </button>
                      <button
                        onClick={() => onInspect(acc)}
                        className="btn-secondary rounded-lg px-2.5 py-1 text-[11px]"
                      >
                        Inspect
                      </button>
                      <button
                        onClick={() => onLaunchSelected([acc.id])}
                        className="btn-primary rounded-lg px-2.5 py-1 text-[11px]"
                      >
                        Launch
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
