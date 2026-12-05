import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Save,
  Copy,
  Eye,
  EyeOff,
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
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Wrench,
  Home,
  User,
  ArrowLeftRight,
  Wallet,
  Users,
  ShoppingBag,
  ExternalLink,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import { api } from "../api";
import type { AccountView } from "../types";
import { CheckSvg, RobuxSvg } from "./ObsidianIcons";

type InspectorTab = "profile" | "utilities" | "browser";

interface Props {
  account: AccountView;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
  mode?: "docked" | "modal";
  onStepAccount?: (dir: -1 | 1) => void;
  accountIndexLabel?: string;
}

function normalizeRobloxUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, url: "https://www.roblox.com/home" };
  }
  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^http:\/\//i, "https://");
  } else if (/^([a-z0-9-]+\.)?roblox\.com(\/|$)/i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else {
    const cleanPath = candidate.replace(/^\/+/, "");
    candidate = `https://www.roblox.com/${cleanPath}`;
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || (host !== "roblox.com" && !host.endsWith(".roblox.com"))) {
      return { ok: false, error: "Only official *.roblox.com HTTPS paths are allowed." };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: "Enter a valid roblox.com path (e.g. /games/2753915549)." };
  }
}

export const AccountInspector: React.FC<Props> = React.memo(({
  account,
  onClose,
  onUpdated,
  onToast,
  mode = "modal",
  onStepAccount,
  accountIndexLabel,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>("profile");

  // Profile & Tags state
  const [alias, setAlias] = useState(account.alias);
  const [group, setGroup] = useState(account.group);
  const [description, setDescription] = useState(account.description);
  const [tagsText, setTagsText] = useState(account.tags.join(", "));
  const [maxFps, setMaxFps] = useState(account.maxFps ? String(account.maxFps) : "");
  const [fields, setFields] = useState<[string, string][]>(Object.entries(account.fields));
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");

  // Cookie reveal/copy state
  const [revealedCookie, setRevealedCookie] = useState<string | null>(null);
  const [revealingCookie, setRevealingCookie] = useState(false);
  const [copiedCookie, setCopiedCookie] = useState(false);

  // Roblox Account Utilities state
  const [pin, setPin] = useState("");
  const [displayName, setDisplayName] = useState(account.displayName ?? "");
  const [followPrivacy, setFollowPrivacy] = useState("All");
  const [targetUser, setTargetUser] = useState("");
  const [quickLoginCode, setQuickLoginCode] = useState("");
  const [confirmRotate, setConfirmRotate] = useState(false);

  // Isolated Browser custom path state
  const [customPath, setCustomPath] = useState("");
  const [openingDest, setOpeningDest] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);

  const tagsKey = account.tags.join("\0");
  const fieldsKey = JSON.stringify(account.fields);

  // Re-sync local state only when switching accounts or when persisted metadata values change
  // (primitive keys prevent background 30s presence polls from wiping unsaved edits mid-typing)
  useEffect(() => {
    const parsedAccountTags = tagsKey ? tagsKey.split("\0") : [];
    const parsedAccountFields = JSON.parse(fieldsKey) as Record<string, string>;
    setAlias(account.alias);
    setGroup(account.group);
    setDescription(account.description);
    setTagsText(parsedAccountTags.join(", "));
    setMaxFps(account.maxFps ? String(account.maxFps) : "");
    setFields(Object.entries(parsedAccountFields));
    setNewKey("");
    setNewVal("");
    setDisplayName(account.displayName ?? "");
  }, [
    account.id,
    account.alias,
    account.group,
    account.description,
    tagsKey,
    account.maxFps,
    fieldsKey,
    account.displayName,
  ]);

  // Clear sensitive/transient state strictly whenever switching to a different account
  useEffect(() => {
    setRevealedCookie(null);
    setCopiedCookie(false);
    setPin("");
    setTargetUser("");
    setQuickLoginCode("");
    setConfirmRotate(false);
    setCustomPath("");
  }, [account.id]);

  // Auto-disarm destructive session rotation after 4 seconds
  useEffect(() => {
    if (!confirmRotate) return;
    const timer = window.setTimeout(() => setConfirmRotate(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmRotate]);

  // Auto-reset cookie copied indicator
  useEffect(() => {
    if (!copiedCookie) return;
    const timer = window.setTimeout(() => setCopiedCookie(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedCookie]);

  const parsedTags = useMemo(
    () =>
      tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    [tagsText]
  );

  const isDirty = useMemo(() => {
    if (alias !== account.alias) return true;
    if (group !== account.group) return true;
    if (description !== account.description) return true;

    const origFps = account.maxFps ? String(account.maxFps) : "";
    if (maxFps.trim() !== origFps) return true;

    if (parsedTags.length !== account.tags.length) return true;
    for (let i = 0; i < parsedTags.length; i++) {
      if (parsedTags[i] !== account.tags[i]) return true;
    }

    const origEntries = Object.entries(account.fields);
    const curClean = fields.filter(([k]) => k.trim().length > 0);
    if (curClean.length !== origEntries.length) return true;
    for (let i = 0; i < curClean.length; i++) {
      if (curClean[i][0].trim() !== origEntries[i][0] || curClean[i][1] !== origEntries[i][1]) {
        return true;
      }
    }
    return false;
  }, [alias, group, description, maxFps, parsedTags, fields, account]);

  const resetForm = () => {
    setAlias(account.alias);
    setGroup(account.group);
    setDescription(account.description);
    setTagsText(account.tags.join(", "));
    setMaxFps(account.maxFps ? String(account.maxFps) : "");
    setFields(Object.entries(account.fields));
    setNewKey("");
    setNewVal("");
  };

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
        group: group.trim() || "Default",
        tags: parsedTags,
        maxFps: parsedFps && !Number.isNaN(parsedFps) ? parsedFps : null,
        fields: fieldsObj,
      });
      await onUpdated();
      onToast("success", "Account updated", `Saved metadata for @${account.username}`);
    } catch (err) {
      onToast("error", "Failed to save", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRevealCookie = async () => {
    if (revealedCookie !== null) {
      setRevealedCookie(null);
      return;
    }
    setRevealingCookie(true);
    try {
      const cookie = await api.revealAccountCookie(account.id);
      setRevealedCookie(cookie);
    } catch (err) {
      onToast("error", "Could not reveal cookie", String(err));
    } finally {
      setRevealingCookie(false);
    }
  };

  const handleCopyCookie = async () => {
    try {
      const cookie = revealedCookie ?? (await api.revealAccountCookie(account.id));
      await navigator.clipboard.writeText(cookie);
      setCopiedCookie(true);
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

  const handleOpenDestination = async (label: string, url: string) => {
    setOpeningDest(label);
    try {
      await api.openAccountBrowser(account.id, url);
      onToast("info", `Opened ${label}`, `Signed in as @${account.username}`);
    } catch (err) {
      onToast("error", "Browser failed", String(err));
    } finally {
      setOpeningDest(null);
    }
  };

  const handleOpenCustomPath = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = normalizeRobloxUrl(customPath);
    if (!res.ok) {
      onToast("error", "Invalid Roblox URL", res.error);
      return;
    }
    await handleOpenDestination("Custom Page", res.url);
  };

  const browserDestinations = useMemo(
    () => [
      {
        label: "Home",
        sub: "Dashboard & feed",
        url: "https://www.roblox.com/home",
        icon: Home,
      },
      {
        label: "Profile",
        sub: `User #${account.userId}`,
        url: `https://www.roblox.com/users/${account.userId}/profile`,
        icon: User,
      },
      {
        label: "Trades",
        sub: "Inbound & outbound",
        url: "https://www.roblox.com/trades",
        icon: ArrowLeftRight,
      },
      {
        label: "Transactions",
        sub: "Robux & sales log",
        url: "https://www.roblox.com/transactions",
        icon: Wallet,
      },
      {
        label: "Groups",
        sub: "Communities & payouts",
        url: "https://www.roblox.com/my/groups",
        icon: Users,
      },
      {
        label: "Catalog",
        sub: "Marketplace & items",
        url: "https://www.roblox.com/catalog",
        icon: ShoppingBag,
      },
    ],
    [account.userId]
  );

  const panelContent = (
    <div
      className={
        mode === "docked"
          ? "glass-panel rounded-2xl border border-white/10 flex flex-col overflow-hidden h-[calc(100vh-146px)] max-h-[860px]"
          : "glass-panel w-full max-w-lg h-full border-l border-white/10 flex flex-col overflow-hidden"
      }
    >
      {/* Inspector Header */}
      <div className="px-4 py-3.5 border-b border-white/[0.08] space-y-3 shrink-0">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            {account.avatarUrl ? (
              <img
                src={account.avatarUrl}
                alt={account.username}
                loading="lazy"
                decoding="async"
                className="w-11 h-11 rounded-xl object-cover border border-white/10 bg-zinc-900 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-accent-soft border border-accent flex items-center justify-center font-bold text-xs text-accent shrink-0">
                {account.username.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-semibold text-white truncate">
                  {account.alias || account.displayName || account.username}
                </h2>
              </div>
              <div className="text-[11px] text-zinc-400 font-mono truncate mt-0.5">
                @{account.username} | {account.userId}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                {account.valid ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-emerald-500/12 text-emerald-300 border border-emerald-400/20">
                    <ShieldCheck className="w-2.5 h-2.5" />
                    Valid
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-rose-500/12 text-rose-300 border border-rose-400/25">
                    <ShieldAlert className="w-2.5 h-2.5" />
                    Expired
                  </span>
                )}
                {account.robux !== null && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-amber-500/10 text-amber-300 border border-amber-400/20">
                    <RobuxSvg className="w-2.5 h-2.5" />
                    {account.robux.toLocaleString()}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Stepper & Close */}
          <div className="flex items-center gap-1 shrink-0">
            {onStepAccount && (
              <div className="flex items-center rounded-xl bg-black/35 border border-white/[0.08] p-0.5">
                <button
                  type="button"
                  onClick={() => onStepAccount(-1)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                  title="Previous account"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                {accountIndexLabel && (
                  <span className="px-1.5 text-[10.5px] font-mono text-zinc-400 select-none">
                    {accountIndexLabel}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onStepAccount(1)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                  title="Next account"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              title="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 3-Tab Segmented Navigation */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/40 border border-white/[0.07]">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`rounded-lg py-1.5 px-2 text-[11px] font-medium flex items-center justify-center gap-1.5 border transition-colors ${
              activeTab === "profile"
                ? "accent-tab-active"
                : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
            }`}
          >
            <SlidersHorizontal className="w-3 h-3 shrink-0" />
            <span className="truncate">Profile</span>
            {isDirty && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                title="Unsaved changes"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("utilities")}
            className={`rounded-lg py-1.5 px-2 text-[11px] font-medium flex items-center justify-center gap-1.5 border transition-colors ${
              activeTab === "utilities"
                ? "accent-tab-active"
                : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
            }`}
          >
            <Wrench className="w-3 h-3 shrink-0" />
            <span className="truncate">Utilities</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("browser")}
            className={`rounded-lg py-1.5 px-2 text-[11px] font-medium flex items-center justify-center gap-1.5 border transition-colors ${
              activeTab === "browser"
                ? "accent-tab-active"
                : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
            }`}
          >
            <Globe className="w-3 h-3 shrink-0" />
            <span className="truncate">Browser</span>
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {/* TAB 1: Profile & Tags */}
        {activeTab === "profile" && (
          <form onSubmit={handleSaveMeta} className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Alias</label>
                <input
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="Custom nickname"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Group</label>
                <input
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder="Default"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Tags (comma-separated)</label>
                <input
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="main, trading, event"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Max FPS Override</label>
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

            {parsedTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {parsedTags.map((tag, idx) => (
                  <span
                    key={`${tag}-${idx}`}
                    className="accent-badge px-2 py-0.5 rounded-full text-[10.5px] font-medium"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Notes / Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Account purpose, inventory notes, schedules..."
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs resize-none"
              />
            </div>

            {/* Custom Key/Value Fields */}
            <div className="space-y-2 pt-1 border-t border-white/[0.06]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-400">Custom Key / Value Fields</span>
                <span className="text-[10px] font-mono text-zinc-500">{fields.length} field(s)</span>
              </div>
              {fields.map(([k, v], i) => (
                <div key={i} className="flex gap-1.5">
                  <input
                    value={k}
                    onChange={(e) => {
                      const next = [...fields];
                      next[i] = [e.target.value, v];
                      setFields(next);
                    }}
                    placeholder="Key"
                    className="obsidian-input w-[38%] rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                  <input
                    value={v}
                    onChange={(e) => {
                      const next = [...fields];
                      next[i] = [k, e.target.value];
                      setFields(next);
                    }}
                    placeholder="Value"
                    className="obsidian-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setFields(fields.filter((_, idx) => idx !== i))}
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                    title="Delete field"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex gap-1.5">
                <input
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="New key"
                  className="obsidian-input w-[38%] rounded-lg px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  value={newVal}
                  onChange={(e) => setNewVal(e.target.value)}
                  placeholder="New value"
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
                  title="Add custom field"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Cookie Vault Security Card */}
            <div className="rounded-xl p-3 bg-white/[0.025] border border-white/[0.07] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                  <KeyRound className="w-3.5 h-3.5 text-accent" />
                  <span>.ROBLOSECURITY Cookie</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={revealingCookie || !account.hasCookie}
                    onClick={handleToggleRevealCookie}
                    className="btn-secondary rounded-lg px-2 py-1 text-[11px] flex items-center gap-1 disabled:opacity-45"
                  >
                    {revealedCookie !== null ? (
                      <>
                        <EyeOff className="w-3 h-3" />
                        Hide
                      </>
                    ) : (
                      <>
                        <Eye className="w-3 h-3" />
                        {revealingCookie ? "Loading..." : "Reveal"}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!account.hasCookie}
                    onClick={handleCopyCookie}
                    className="btn-secondary rounded-lg px-2 py-1 text-[11px] flex items-center gap-1 disabled:opacity-45"
                  >
                    {copiedCookie ? (
                      <>
                        <CheckSvg className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-300">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-accent" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
              {revealedCookie !== null ? (
                <div className="rounded-lg bg-black/50 border border-white/[0.08] p-2 font-mono text-[10.5px] text-zinc-300 break-all max-h-24 overflow-y-auto select-all">
                  {revealedCookie}
                </div>
              ) : (
                <div className="text-[11px] text-zinc-500">
                  {account.hasCookie
                    ? "Encrypted in vault. Click Reveal or Copy only when needed."
                    : "No cookie stored for this account."}
                </div>
              )}
            </div>

            {/* Save Bar with Dirty Indicator */}
            <div className="pt-2 border-t border-white/[0.07] space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                {isDirty ? (
                  <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    Unsaved profile changes
                  </span>
                ) : (
                  <span className="text-zinc-500">All vault metadata saved</span>
                )}
                {isDirty && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="text-zinc-400 hover:text-white inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Revert
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={busy || !isDirty}
                className="btn-primary w-full rounded-xl py-2.5 text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-45"
              >
                <Save className="w-3.5 h-3.5" />
                {busy ? "Saving..." : isDirty ? "Save Vault Changes" : "Saved"}
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: Roblox Utilities */}
        {activeTab === "utilities" && (
          <div className="space-y-3">
            {/* Unlock PIN */}
            <div className="rounded-xl p-3 bg-white/[0.025] border border-white/[0.07] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                Unlock Account PIN
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="4-digit PIN"
                  className="obsidian-input flex-1 rounded-xl px-3 py-1.5 text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={busy || pin.length !== 4}
                  onClick={() =>
                    runUtility("Unlock PIN", () => api.unlockAccountPin(account.id, pin))
                  }
                  className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-45 shrink-0"
                >
                  Unlock
                </button>
              </div>
            </div>

            {/* Display Name */}
            <div className="rounded-xl p-3 bg-white/[0.025] border border-white/[0.07] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <UserCheck className="w-3.5 h-3.5 text-accent" />
                Display Name
              </div>
              <div className="flex gap-2">
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="New Display Name"
                  className="obsidian-input flex-1 rounded-xl px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={busy || !displayName.trim()}
                  onClick={() =>
                    runUtility("Display Name", () =>
                      api.setAccountDisplayName(account.id, displayName)
                    )
                  }
                  className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-45 shrink-0"
                >
                  Set Name
                </button>
              </div>
            </div>

            {/* Follow Privacy */}
            <div className="rounded-xl p-3 bg-white/[0.025] border border-white/[0.07] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <Shield className="w-3.5 h-3.5 text-sky-300" />
                Follow / Join Privacy
              </div>
              <div className="flex gap-2">
                <select
                  value={followPrivacy}
                  onChange={(e) => setFollowPrivacy(e.target.value)}
                  className="obsidian-input flex-1 rounded-xl px-3 py-1.5 text-xs"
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
                  className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-45 shrink-0"
                >
                  Apply
                </button>
              </div>
            </div>

            {/* Friend / Block User */}
            <div className="rounded-xl p-3 bg-white/[0.025] border border-white/[0.07] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <UserPlus className="w-3.5 h-3.5 text-emerald-300" />
                Friend & Block Controls
              </div>
              <input
                value={targetUser}
                onChange={(e) => setTargetUser(e.target.value)}
                placeholder="Target Roblox username..."
                className="obsidian-input w-full rounded-xl px-3 py-1.5 text-xs"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={busy || !targetUser.trim()}
                  onClick={() =>
                    runUtility("Friend Request", () =>
                      api.sendFriendRequest(account.id, targetUser)
                    )
                  }
                  className="btn-secondary rounded-lg py-1.5 text-[11px] font-medium flex items-center justify-center gap-1 disabled:opacity-45"
                >
                  <UserPlus className="w-3 h-3 text-emerald-300" />
                  Add
                </button>
                <button
                  type="button"
                  disabled={busy || !targetUser.trim()}
                  onClick={() =>
                    runUtility("Block User", () => api.blockUser(account.id, targetUser, false))
                  }
                  className="btn-secondary rounded-lg py-1.5 text-[11px] font-medium flex items-center justify-center gap-1 disabled:opacity-45"
                >
                  <Ban className="w-3 h-3 text-rose-300" />
                  Block
                </button>
                <button
                  type="button"
                  disabled={busy || !targetUser.trim()}
                  onClick={() =>
                    runUtility("Unblock User", () => api.blockUser(account.id, targetUser, true))
                  }
                  className="btn-secondary rounded-lg py-1.5 text-[11px] font-medium disabled:opacity-45"
                >
                  Unblock
                </button>
              </div>
            </div>

            {/* Quick Login Code */}
            <div className="rounded-xl p-3 bg-white/[0.025] border border-white/[0.07] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <Smartphone className="w-3.5 h-3.5 text-accent" />
                Roblox Quick Login Approval
              </div>
              <div className="flex gap-2">
                <input
                  maxLength={6}
                  value={quickLoginCode}
                  onChange={(e) => setQuickLoginCode(e.target.value.toUpperCase())}
                  placeholder="6-char code"
                  className="obsidian-input flex-1 rounded-xl px-3 py-1.5 text-xs font-mono uppercase"
                />
                <button
                  type="button"
                  disabled={busy || quickLoginCode.trim().length !== 6}
                  onClick={() =>
                    runUtility("Quick Login", () =>
                      api.approveQuickLogin(account.id, quickLoginCode)
                    )
                  }
                  className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-45 shrink-0"
                >
                  Approve
                </button>
              </div>
            </div>

            {/* Sign Out Other Sessions (2-click safety) */}
            <div className="rounded-xl p-3 bg-amber-500/[0.06] border border-amber-400/20 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                Session Security
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Invalidates all other active Roblox logins and rotates this account's stored cookie.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!confirmRotate) {
                    setConfirmRotate(true);
                    return;
                  }
                  setConfirmRotate(false);
                  runUtility("Rotate Session", () => api.signOutOtherSessions(account.id));
                }}
                className={`w-full rounded-xl py-2 text-xs font-semibold flex items-center justify-center gap-2 border transition-colors disabled:opacity-45 ${
                  confirmRotate
                    ? "bg-rose-500/25 hover:bg-rose-500/35 text-rose-100 border-rose-400/45"
                    : "bg-amber-500/12 hover:bg-amber-500/20 text-amber-200 border-amber-400/25"
                }`}
              >
                <LogOut className="w-3.5 h-3.5" />
                {confirmRotate
                  ? "Confirm Sign Out Other Sessions?"
                  : "Sign Out Other Sessions & Rotate Cookie"}
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: Isolated Browser */}
        {activeTab === "browser" && (
          <div className="space-y-4">
            <div className="rounded-xl p-3 bg-sky-500/[0.07] border border-sky-400/20 text-[11px] text-sky-200/90 leading-relaxed flex items-start gap-2.5">
              <Globe className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <div>
                Opens an isolated incognito WebView2 window pre-authenticated as{" "}
                <span className="font-mono font-semibold text-white">@{account.username}</span>{" "}
                without touching your main browser sessions.
              </div>
            </div>

            {/* 6 Quick-Launch Destination Cards */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Quick Destinations
              </div>
              <div className="grid grid-cols-2 gap-2">
                {browserDestinations.map((dest) => {
                  const Icon = dest.icon;
                  const isOpening = openingDest === dest.label;
                  return (
                    <button
                      key={dest.label}
                      type="button"
                      disabled={isOpening}
                      onClick={() => handleOpenDestination(dest.label, dest.url)}
                      className="glass-card rounded-xl p-3 text-left flex items-start gap-2.5 group disabled:opacity-50"
                    >
                      <div className="p-2 rounded-lg bg-accent-soft border border-accent text-accent shrink-0">
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white flex items-center justify-between gap-1">
                          <span className="truncate">{dest.label}</span>
                          <ExternalLink className="w-3 h-3 text-zinc-500 group-hover:text-accent shrink-0 transition-colors" />
                        </div>
                        <div className="text-[10.5px] text-zinc-500 truncate mt-0.5">
                          {isOpening ? "Opening..." : dest.sub}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom roblox.com Path Launcher */}
            <form
              onSubmit={handleOpenCustomPath}
              className="rounded-xl p-3.5 bg-white/[0.025] border border-white/[0.07] space-y-2.5"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Custom roblox.com Path
              </div>
              <div className="flex items-center rounded-xl obsidian-input overflow-hidden focus-within:border-accent">
                <span className="px-2.5 py-2 text-[11px] font-mono text-zinc-500 bg-white/[0.03] border-r border-white/[0.07] shrink-0 select-none">
                  roblox.com/
                </span>
                <input
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  placeholder="games/2753915549 or full URL"
                  className="bg-transparent flex-1 px-2.5 py-2 text-xs font-mono text-white focus:outline-none min-w-0"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: "/my/account", path: "my/account" },
                  { label: "/games", path: "discover" },
                  { label: "/my/avatar", path: "my/avatar" },
                  { label: "/redeem", path: "redeem" },
                ].map((chip) => (
                  <button
                    key={chip.path}
                    type="button"
                    onClick={() => setCustomPath(chip.path)}
                    className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-zinc-400 hover:text-white border border-white/[0.07] transition-colors"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={openingDest === "Custom Page"}
                className="btn-primary w-full rounded-xl py-2 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {openingDest === "Custom Page" ? "Opening Window..." : "Launch Custom Path"}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );

  if (mode === "docked") {
    return panelContent;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {panelContent}
    </div>
  );
});
