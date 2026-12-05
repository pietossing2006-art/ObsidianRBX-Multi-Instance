import React, { useCallback, useMemo, useState } from "react";
import {
  Layers,
  Plus,
  Play,
  Pencil,
  Trash2,
  Grid2x2,
  Gauge,
  ShieldCheck,
  X,
  CheckSquare,
  Square,
  Save,
} from "lucide-react";
import { api } from "../api";
import type { AccountView, LaunchSquad } from "../types";

interface Props {
  squads: LaunchSquad[];
  accounts: AccountView[];
  onSquadsChanged: (squads: LaunchSquad[]) => void;
  onLaunchSquad: (squad: LaunchSquad) => Promise<void>;
  launching: boolean;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

const EMPTY_SQUAD = (): LaunchSquad => ({
  id: "",
  name: "",
  description: "",
  accountIds: [],
  placeId: null,
  jobId: null,
  vipLink: null,
  followUsername: null,
  shuffleServer: false,
  shuffleLowest: false,
  autoTile: true,
  tileColumns: null,
  overrideFps: null,
  enableWatchdog: true,
  lastLaunched: null,
});

interface SquadCardProps {
  sq: LaunchSquad;
  accountMap: Map<string, AccountView>;
  launching: boolean;
  onEdit: (sq: LaunchSquad) => void;
  onDelete: (sq: LaunchSquad) => void;
  onLaunch: (sq: LaunchSquad) => Promise<void>;
}

const SquadCard = React.memo<SquadCardProps>(
  ({ sq, accountMap, launching, onEdit, onDelete, onLaunch }) => {
    const members = useMemo(
      () =>
        sq.accountIds
          .map((id) => accountMap.get(id))
          .filter((a): a is AccountView => Boolean(a)),
      [sq.accountIds, accountMap]
    );
    const lastLaunchedLabel = useMemo(
      () =>
        sq.lastLaunched
          ? `Last launched ${new Date(sq.lastLaunched).toLocaleString()}`
          : "Never launched yet",
      [sq.lastLaunched]
    );

    return (
      <div className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">{sq.name}</h3>
              {sq.description && (
                <p className="text-xs text-zinc-400 mt-0.5">{sq.description}</p>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => onEdit(sq)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/8"
                title="Edit squad"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onDelete(sq)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10"
                title="Delete squad"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Overlapping Member Avatars */}
          <div className="flex items-center gap-2.5">
            <div className="flex -space-x-2">
              {members.slice(0, 6).map((m) =>
                m.avatarUrl ? (
                  <img
                    key={m.id}
                    src={m.avatarUrl}
                    alt={m.username}
                    title={m.alias || m.username}
                    loading="lazy"
                    decoding="async"
                    className="w-8 h-8 rounded-xl object-cover border-2 border-[#13131d] bg-zinc-900"
                  />
                ) : (
                  <div
                    key={m.id}
                    title={m.alias || m.username}
                    className="w-8 h-8 rounded-xl bg-accent-soft border-2 border-[#13131d] flex items-center justify-center text-[10px] font-bold text-accent"
                  >
                    {m.username.slice(0, 2).toUpperCase()}
                  </div>
                )
              )}
              {members.length > 6 && (
                <div className="w-8 h-8 rounded-xl bg-white/10 border-2 border-[#13131d] flex items-center justify-center text-[10px] font-mono text-zinc-200">
                  +{members.length - 6}
                </div>
              )}
            </div>
            <span className="text-xs text-zinc-400">
              {members.length} account(s)
            </span>
          </div>

          {/* Target & Automation Badges */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {sq.vipLink ? (
              <span className="px-2 py-0.5 rounded-full accent-badge">
                VIP / Share Server
              </span>
            ) : sq.followUsername ? (
              <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/25">
                Follow @{sq.followUsername}
              </span>
            ) : sq.placeId ? (
              <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-200 border border-white/10 font-mono">
                Place {sq.placeId}
                {sq.shuffleServer ? (sq.shuffleLowest ? " (Lowest)" : " (Shuffle)") : ""}
              </span>
            ) : null}

            {sq.autoTile && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/12 text-sky-300 border border-sky-400/20">
                <Grid2x2 className="w-3 h-3" />
                Auto-Tile{sq.tileColumns ? ` (${sq.tileColumns} col)` : ""}
              </span>
            )}

            {sq.overrideFps && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-300 border border-amber-400/20 font-mono">
                <Gauge className="w-3 h-3" />
                {sq.overrideFps} FPS
              </span>
            )}

            {sq.enableWatchdog && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-400/20">
                <ShieldCheck className="w-3 h-3" />
                Auto-Rejoin
              </span>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between">
          <span className="text-[11px] text-zinc-500">{lastLaunchedLabel}</span>
          <button
            onClick={() => onLaunch(sq)}
            disabled={launching || members.length === 0}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {launching ? "Launching..." : "Launch Squad"}
          </button>
        </div>
      </div>
    );
  }
);

export const SquadsView: React.FC<Props> = React.memo(({
  squads,
  accounts,
  onSquadsChanged,
  onLaunchSquad,
  launching,
  onToast,
}) => {
  const [editing, setEditing] = useState<LaunchSquad | null>(null);
  const [placeStr, setPlaceStr] = useState("");
  const [fpsStr, setFpsStr] = useState("");
  const [saving, setSaving] = useState(false);

  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const editingAccountSet = useMemo(
    () => new Set(editing?.accountIds ?? []),
    [editing?.accountIds]
  );

  const groups = useMemo(() => {
    const s = new Set<string>();
    accounts.forEach((a) => s.add(a.group || "Default"));
    return Array.from(s).sort();
  }, [accounts]);

  const openEditor = useCallback((squad?: LaunchSquad) => {
    const base = squad ? { ...squad, accountIds: [...squad.accountIds] } : EMPTY_SQUAD();
    setEditing(base);
    setPlaceStr(base.placeId ? String(base.placeId) : "");
    setFpsStr(base.overrideFps ? String(base.overrideFps) : "");
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.name.trim()) {
      onToast("error", "Squad name required");
      return;
    }
    if (editing.accountIds.length === 0) {
      onToast("error", "Select at least one account for this squad");
      return;
    }
    setSaving(true);
    try {
      const parsedPlace = parseInt(placeStr.trim(), 10);
      const parsedFps = parseInt(fpsStr.trim(), 10);
      const payload: LaunchSquad = {
        ...editing,
        name: editing.name.trim(),
        description: editing.description.trim(),
        placeId: !Number.isNaN(parsedPlace) && parsedPlace > 0 ? parsedPlace : null,
        jobId: editing.jobId?.trim() || null,
        vipLink: editing.vipLink?.trim() || null,
        followUsername: editing.followUsername?.trim() || null,
        overrideFps: !Number.isNaN(parsedFps) && parsedFps >= 15 ? parsedFps : null,
      };
      const updated = await api.saveSquad(payload);
      onSquadsChanged(updated);
      setEditing(null);
      onToast("success", "Launch Squad Saved", payload.name);
    } catch (err) {
      onToast("error", "Failed to save squad", String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = useCallback(
    async (sq: LaunchSquad) => {
      try {
        const updated = await api.deleteSquad(sq.id);
        onSquadsChanged(updated);
        onToast("info", `Deleted squad "${sq.name}"`);
      } catch (err) {
        onToast("error", "Delete failed", String(err));
      }
    },
    [onSquadsChanged, onToast]
  );

  const toggleSquadAccount = (id: string) => {
    if (!editing) return;
    const exists = editing.accountIds.includes(id);
    setEditing({
      ...editing,
      accountIds: exists
        ? editing.accountIds.filter((x) => x !== id)
        : [...editing.accountIds, id],
    });
  };

  const addGroupToSquad = (grp: string) => {
    if (!editing) return;
    const ids = accounts.filter((a) => (a.group || "Default") === grp).map((a) => a.id);
    const merged = Array.from(new Set([...editing.accountIds, ...ids]));
    setEditing({ ...editing, accountIds: merged });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Launch Squads</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Save reusable 1-click multi-account presets with game targets, auto-tiling, FPS caps, and Watchdog enrollment.
          </p>
        </div>
        <button
          onClick={() => openEditor()}
          className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          New Launch Squad
        </button>
      </div>

      {squads.length === 0 ? (
        <div className="glass-panel rounded-3xl py-16 px-6 text-center space-y-3">
          <Layers className="w-9 h-9 text-accent opacity-65 mx-auto" />
          <div className="text-sm font-semibold text-white">No Launch Squads Yet</div>
          <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
            Bundle your alt accounts, target Place ID or VIP link, window grid columns, FPS cap, and
            Crash Watchdog into a single 1-click launch card.
          </p>
          <button
            onClick={() => openEditor()}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 mt-1"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Your First Squad
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {squads.map((sq) => (
            <SquadCard
              key={sq.id}
              sq={sq}
              accountMap={accountMap}
              launching={launching}
              onEdit={openEditor}
              onDelete={handleDelete}
              onLaunch={onLaunchSquad}
            />
          ))}
        </div>
      )}

      {/* Squad Builder Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="glass-panel rounded-3xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-white/[0.07] flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">
                {editing.id ? "Edit Launch Squad" : "Create Launch Squad"}
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-white/8"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Squad Name</label>
                  <input
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder="e.g. AFK Grind Squad (4 Alts)"
                    className="obsidian-input w-full rounded-xl px-3.5 py-2 text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Description (Optional)</label>
                  <input
                    value={editing.description}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                    placeholder="VIP farming + 30 FPS cap"
                    className="obsidian-input w-full rounded-xl px-3.5 py-2 text-xs"
                  />
                </div>
              </div>

              {/* Target Destination */}
              <div className="space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Launch Target
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Place ID</label>
                    <input
                      value={placeStr}
                      onChange={(e) => setPlaceStr(e.target.value)}
                      placeholder="e.g. 2753915549"
                      className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Job ID (Optional)</label>
                    <input
                      value={editing.jobId ?? ""}
                      onChange={(e) => setEditing({ ...editing, jobId: e.target.value })}
                      placeholder="Specific server UUID"
                      className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">VIP / Share Link</label>
                    <input
                      value={editing.vipLink ?? ""}
                      onChange={(e) => setEditing({ ...editing, vipLink: e.target.value })}
                      placeholder="https://www.roblox.com/share?code=..."
                      className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Or Follow Username</label>
                    <input
                      value={editing.followUsername ?? ""}
                      onChange={(e) => setEditing({ ...editing, followUsername: e.target.value })}
                      placeholder="Target username"
                      className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editing.shuffleServer}
                      onChange={(e) =>
                        setEditing({ ...editing, shuffleServer: e.target.checked })
                      }
                      className="accent-checkbox"
                    />
                    Shuffle Public Server
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editing.shuffleLowest}
                      disabled={!editing.shuffleServer}
                      onChange={(e) =>
                        setEditing({ ...editing, shuffleLowest: e.target.checked })
                      }
                      className="accent-checkbox"
                    />
                    Pick Lowest Population
                  </label>
                </div>
              </div>

              {/* Automation Options */}
              <div className="space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Squad Automation
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.06] flex items-center gap-2.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editing.autoTile}
                      onChange={(e) => setEditing({ ...editing, autoTile: e.target.checked })}
                      className="accent-checkbox"
                    />
                    <span>Auto-Tile Windows</span>
                  </label>

                  <div>
                    <select
                      value={editing.tileColumns ?? ""}
                      disabled={!editing.autoTile}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          tileColumns: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      className="obsidian-input w-full h-full rounded-xl px-3 py-2 text-xs disabled:opacity-40"
                    >
                      <option value="" className="bg-[#12121b]">Grid: Auto Columns</option>
                      <option value="2" className="bg-[#12121b]">Grid: 2 Columns</option>
                      <option value="3" className="bg-[#12121b]">Grid: 3 Columns</option>
                      <option value="4" className="bg-[#12121b]">Grid: 4 Columns</option>
                    </select>
                  </div>

                  <input
                    type="number"
                    min={15}
                    max={2400}
                    value={fpsStr}
                    onChange={(e) => setFpsStr(e.target.value)}
                    placeholder="FPS Override (e.g. 30)"
                    className="obsidian-input rounded-xl px-3 py-2 text-xs font-mono"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.enableWatchdog}
                    onChange={(e) => setEditing({ ...editing, enableWatchdog: e.target.checked })}
                    className="accent-emerald-500"
                  />
                  Automatically enroll launched accounts in Crash & Disconnect Auto-Rejoin Watchdog
                </label>
              </div>

              {/* Account Selector */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Squad Accounts ({editing.accountIds.length} selected)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {groups.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => addGroupToSquad(g)}
                        className="text-[10.5px] px-2 py-0.5 rounded-lg bg-white/[0.05] hover:bg-accent-soft hover:border-accent text-zinc-300 border border-white/[0.08] transition"
                      >
                        + Group: {g}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                  {accounts.map((acc) => {
                    const checked = editingAccountSet.has(acc.id);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => toggleSquadAccount(acc.id)}
                        className={`p-2 rounded-xl border text-left flex items-center gap-2 text-xs transition-all ${
                          checked
                            ? "bg-accent-soft border-accent text-white"
                            : "bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="w-3.5 h-3.5 text-accent shrink-0" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
                        )}
                        <span className="truncate">{acc.alias || acc.username}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-white/[0.07] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="btn-secondary rounded-xl px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-primary rounded-xl px-5 py-2 text-xs font-semibold flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? "Saving..." : "Save Squad"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
});
