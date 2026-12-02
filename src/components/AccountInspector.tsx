import React, { useState } from "react";
import {
  X,
  Save,
  Copy,
  KeyRound,
  UserCheck,
  Shield,
  Smartphone,
  LogOut,
  Plus,
  Trash2,
  UserPlus,
  Ban,
  Globe,
} from "lucide-react";
import { api } from "../api";
import type { AccountView } from "../types";

interface Props {
  account: AccountView;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const AccountInspector: React.FC<Props> = ({
  account,
  onClose,
  onUpdated,
  onToast,
}) => {
  const [alias, setAlias] = useState(account.alias);
  const [group, setGroup] = useState(account.group);
  const [description, setDescription] = useState(account.description);
  const [tagsText, setTagsText] = useState(account.tags.join(", "));
  const [maxFps, setMaxFps] = useState(account.maxFps ? String(account.maxFps) : "");
  const [fields, setFields] = useState<[string, string][]>(Object.entries(account.fields));
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");

  // Roblox Account Utilities
  const [pin, setPin] = useState("");
  const [displayName, setDisplayName] = useState(account.displayName ?? "");
  const [followPrivacy, setFollowPrivacy] = useState("All");
  const [targetUser, setTargetUser] = useState("");
  const [quickLoginCode, setQuickLoginCode] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const parsedFps = maxFps.trim() ? parseInt(maxFps.trim(), 10) : null;
      const fieldsObj: Record<string, string> = {};
      for (const [k, v] of fields) {
        if (k.trim()) fieldsObj[k.trim()] = v;
      }
      await api.updateAccountMetadata({
        id: account.id,
        alias,
        description,
        group,
        tags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        maxFps: parsedFps && !Number.isNaN(parsedFps) ? parsedFps : null,
        fields: fieldsObj,
      });
      await onUpdated();
      onToast("success", "Account updated", `Saved metadata for ${account.username}`);
    } catch (err) {
      onToast("error", "Failed to save", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCookie = async () => {
    try {
      const cookie = await api.revealAccountCookie(account.id);
      await navigator.clipboard.writeText(cookie);
      onToast("info", "Cookie copied to clipboard", "Clear your clipboard after pasting.");
    } catch (err) {
      onToast("error", "Could not copy cookie", String(err));
    }
  };

  const runUtility = async (label: string, fn: () => Promise<string | unknown>) => {
    setBusy(true);
    try {
      const res = await fn();
      await onUpdated();
      onToast("success", label, typeof res === "string" ? res : undefined);
    } catch (err) {
      onToast("error", `${label} failed`, String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end">
      <div className="glass-panel w-full max-w-lg h-full border-l border-white/10 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {account.avatarUrl ? (
              <img
                src={account.avatarUrl}
                alt={account.username}
                className="w-11 h-11 rounded-2xl object-cover border border-white/10"
              />
            ) : (
              <div className="w-11 h-11 rounded-2xl bg-violet-500/20 flex items-center justify-center font-bold text-violet-200">
                {account.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-white truncate">
                {account.alias || account.username}
              </h2>
              <div className="text-xs text-zinc-400 font-mono truncate">
                @{account.username} • ID {account.userId}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleCopyCookie}
              className="btn-secondary rounded-xl px-2.5 py-1.5 text-xs flex items-center gap-1.5"
              title="Copy .ROBLOSECURITY cookie"
            >
              <Copy className="w-3.5 h-3.5 text-violet-300" />
              Cookie
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-white/8 text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* 1-Click Isolated Signed-In Browser Bar */}
          <div className="rounded-2xl p-3.5 bg-sky-500/[0.07] border border-sky-400/20 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5" />
              Open Signed-In Isolated Browser (WebView2)
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { label: "Home", url: "https://www.roblox.com/home" },
                { label: "Profile", url: `https://www.roblox.com/users/${account.userId}/profile` },
                { label: "Trades", url: "https://www.roblox.com/trades" },
                { label: "Transactions", url: "https://www.roblox.com/transactions" },
                { label: "Groups", url: "https://www.roblox.com/my/groups" },
                { label: "Catalog", url: "https://www.roblox.com/catalog" },
              ].map((dest) => (
                <button
                  key={dest.label}
                  type="button"
                  onClick={() =>
                    api
                      .openAccountBrowser(account.id, dest.url)
                      .then(() =>
                        onToast("info", `Opened ${dest.label}`, `Signed in as @${account.username}`)
                      )
                      .catch((e) => onToast("error", "Browser failed", String(e)))
                  }
                  className="btn-secondary rounded-lg py-1.5 px-2 text-[11px] font-medium hover:text-white"
                >
                  {dest.label}
                </button>
              ))}
            </div>
          </div>

          {/* Metadata Form */}
          <form onSubmit={handleSaveMeta} className="space-y-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Profile & Vault Metadata
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Alias</label>
                <input
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="Custom nickname"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Group</label>
                <input
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Tags (comma-separated)</label>
                <input
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="main, trading, event"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Per-Account FPS Cap Override
                </label>
                <input
                  type="number"
                  min={15}
                  max={2400}
                  value={maxFps}
                  onChange={(e) => setMaxFps(e.target.value)}
                  placeholder="Inherit global"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Notes / Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs resize-none"
              />
            </div>

            {/* Custom Fields */}
            <div className="space-y-2">
              <div className="text-xs text-zinc-400">Custom Key/Value Fields</div>
              {fields.map(([k, v], i) => (
                <div key={i} className="flex gap-2">
                  <input
                    value={k}
                    onChange={(e) => {
                      const next = [...fields];
                      next[i] = [e.target.value, v];
                      setFields(next);
                    }}
                    className="obsidian-input w-1/3 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                  <input
                    value={v}
                    onChange={(e) => {
                      const next = [...fields];
                      next[i] = [k, e.target.value];
                      setFields(next);
                    }}
                    className="obsidian-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setFields(fields.filter((_, idx) => idx !== i))}
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex gap-2">
                <input
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="Field key"
                  className="obsidian-input w-1/3 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  value={newVal}
                  onChange={(e) => setNewVal(e.target.value)}
                  placeholder="Field value"
                  className="obsidian-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newKey.trim()) return;
                    setFields([...fields, [newKey.trim(), newVal]]);
                    setNewKey("");
                    setNewVal("");
                  }}
                  className="btn-secondary rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="btn-primary w-full rounded-xl py-2.5 text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Save className="w-3.5 h-3.5" />
              Save Vault Changes
            </button>
          </form>

          {/* Roblox Live Account Utilities */}
          <div className="pt-4 border-t border-white/[0.07] space-y-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Roblox Account Utilities
            </div>

            {/* Display Name */}
            <div className="flex gap-2">
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="New Display Name"
                className="obsidian-input flex-1 rounded-xl px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={busy || !displayName.trim()}
                onClick={() =>
                  runUtility("Display Name", () =>
                    api.setAccountDisplayName(account.id, displayName)
                  )
                }
                className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
              >
                <UserCheck className="w-3.5 h-3.5 text-violet-300" />
                Set Name
              </button>
            </div>

            {/* Unlock PIN */}
            <div className="flex gap-2">
              <input
                type="password"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                placeholder="4-digit Account PIN"
                className="obsidian-input flex-1 rounded-xl px-3 py-2 text-xs font-mono"
              />
              <button
                type="button"
                disabled={busy || pin.length !== 4}
                onClick={() =>
                  runUtility("Unlock PIN", () => api.unlockAccountPin(account.id, pin))
                }
                className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                Unlock PIN
              </button>
            </div>

            {/* Follow Privacy */}
            <div className="flex gap-2">
              <select
                value={followPrivacy}
                onChange={(e) => setFollowPrivacy(e.target.value)}
                className="obsidian-input flex-1 rounded-xl px-3 py-2 text-xs"
              >
                <option value="All" className="bg-[#12121b]">Everyone can join</option>
                <option value="Followers" className="bg-[#12121b]">Friends, Following & Followers</option>
                <option value="Following" className="bg-[#12121b]">Friends & Following</option>
                <option value="Friends" className="bg-[#12121b]">Friends only</option>
                <option value="NoOne" className="bg-[#12121b]">No one</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runUtility("Follow Privacy", () =>
                    api.setAccountFollowPrivacy(account.id, followPrivacy)
                  )
                }
                className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
              >
                <Shield className="w-3.5 h-3.5 text-sky-300" />
                Apply
              </button>
            </div>

            {/* Friend / Block Target User */}
            <div className="space-y-2">
              <input
                value={targetUser}
                onChange={(e) => setTargetUser(e.target.value)}
                placeholder="Target Roblox username..."
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busy || !targetUser.trim()}
                  onClick={() =>
                    runUtility("Friend Request", () =>
                      api.sendFriendRequest(account.id, targetUser)
                    )
                  }
                  className="btn-secondary rounded-xl py-2 text-xs flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5 text-emerald-300" />
                  Add Friend
                </button>
                <button
                  type="button"
                  disabled={busy || !targetUser.trim()}
                  onClick={() =>
                    runUtility("Block User", () => api.blockUser(account.id, targetUser, false))
                  }
                  className="btn-secondary rounded-xl py-2 text-xs flex items-center justify-center gap-1.5"
                >
                  <Ban className="w-3.5 h-3.5 text-rose-300" />
                  Block
                </button>
                <button
                  type="button"
                  disabled={busy || !targetUser.trim()}
                  onClick={() =>
                    runUtility("Unblock User", () => api.blockUser(account.id, targetUser, true))
                  }
                  className="btn-secondary rounded-xl py-2 text-xs"
                >
                  Unblock
                </button>
              </div>
            </div>

            {/* Roblox Quick Login Approval */}
            <div className="flex gap-2">
              <input
                maxLength={6}
                value={quickLoginCode}
                onChange={(e) => setQuickLoginCode(e.target.value.toUpperCase())}
                placeholder="6-char Quick Login Code"
                className="obsidian-input flex-1 rounded-xl px-3 py-2 text-xs font-mono uppercase"
              />
              <button
                type="button"
                disabled={busy || quickLoginCode.trim().length !== 6}
                onClick={() =>
                  runUtility("Quick Login", () =>
                    api.approveQuickLogin(account.id, quickLoginCode)
                  )
                }
                className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
              >
                <Smartphone className="w-3.5 h-3.5 text-violet-300" />
                Approve
              </button>
            </div>

            {/* Sign out of all other sessions */}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runUtility("Rotate Session", () => api.signOutOtherSessions(account.id))
              }
              className="w-full rounded-xl py-2.5 text-xs font-medium bg-amber-500/12 hover:bg-amber-500/20 text-amber-200 border border-amber-400/25 flex items-center justify-center gap-2"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out All Other Sessions & Rotate Cookie
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
