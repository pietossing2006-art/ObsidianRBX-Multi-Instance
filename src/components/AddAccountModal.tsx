import React, { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  X,
  Globe,
  KeyRound,
  Download,
  FolderOpen,
  CheckCircle2,
  Loader2,
  Layers,
} from "lucide-react";
import { api } from "../api";
import type { AccountView, ImportResult } from "../types";

interface Props {
  initialTab: "login" | "cookie" | "ram";
  detectedRamPath: string | null;
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
}

export const AddAccountModal: React.FC<Props> = ({
  initialTab,
  detectedRamPath,
  onClose,
  onSuccess,
}) => {
  const [tab, setTab] = useState<"login" | "cookie" | "bulk" | "ram">(initialTab);
  const [group, setGroup] = useState("Default");
  const [alias, setAlias] = useState("");
  const [cookie, setCookie] = useState("");
  const [bulkCookies, setBulkCookies] = useState("");
  const [ramPath, setRamPath] = useState(detectedRamPath ?? "");
  const [ramPassword, setRamPassword] = useState("");
  const [ramNeedsPassword, setRamNeedsPassword] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check if detected legacy RAM file requires password
  useEffect(() => {
    if (ramPath) {
      api
        .checkLegacyRamLocked(ramPath)
        .then(setRamNeedsPassword)
        .catch(() => setRamNeedsPassword(false));
    }
  }, [ramPath]);

  // Poll for `.ROBLOSECURITY` while interactive WebView2 login window is open
  useEffect(() => {
    if (!loginOpen) return;
    const timer = window.setInterval(async () => {
      try {
        const added: AccountView | null = await api.captureRobloxLogin(group);
        if (added) {
          setLoginOpen(false);
          await onSuccess(`Signed in and added ${added.username} (${added.userId})`);
          onClose();
        }
      } catch (err) {
        if (String(err).includes("Login window is not open")) {
          setLoginOpen(false);
        }
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [loginOpen, group, onClose, onSuccess]);

  const handleOpenLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.openRobloxLogin();
      setLoginOpen(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureNow = async () => {
    setError(null);
    setBusy(true);
    try {
      const added = await api.captureRobloxLogin(group);
      if (added) {
        setLoginOpen(false);
        await onSuccess(`Captured account ${added.username}`);
        onClose();
      } else {
        setError("Not signed in yet — finish signing in to Roblox in the popup window first.");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddCookie = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const acc = await api.addAccountByCookie(cookie, group, alias);
      await onSuccess(`Verified and added ${acc.username} (${acc.userId})`);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBulkAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const report = await api.bulkAddCookies(bulkCookies, group);
      if (report.added === 0 && report.errors.length > 0) {
        setError(report.errors.slice(0, 3).join(" | "));
      } else {
        await onSuccess(
          `Bulk import complete: ${report.added} added, ${report.failed} failed`
        );
        onClose();
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBrowseRam = async () => {
    const picked = await openDialog({
      multiple: false,
      title: "Select Legacy RAM AccountData.json",
      filters: [{ name: "RAM AccountData", extensions: ["json", "backup"] }],
    });
    if (typeof picked === "string") {
      setRamPath(picked);
    }
  };

  const handleImportRam = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!ramPath.trim()) {
      setError("Select your legacy RAM AccountData.json file first.");
      return;
    }
    setBusy(true);
    try {
      const res: ImportResult = await api.importLegacyRamVault(
        ramPath.trim(),
        ramNeedsPassword || ramPassword ? ramPassword : null
      );
      await onSuccess(
        `Imported ${res.imported} new + ${res.updated} updated accounts (${res.sourceFormat})`
      );
      onClose();
    } catch (err) {
      const msg = String(err);
      if (msg.includes("PASSWORD_REQUIRED")) {
        setRamNeedsPassword(true);
        setError("This legacy RAM vault is password-encrypted. Enter its password below.");
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-panel rounded-3xl w-full max-w-xl p-6 relative">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 className="text-lg font-semibold text-white">Add or Import Accounts</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Sign in via native WebView2, paste cookies, or migrate from legacy RAM.
            </p>
          </div>
          <button
            onClick={() => {
              if (loginOpen) api.closeRobloxLogin();
              onClose();
            }}
            className="p-2 rounded-xl hover:bg-white/8 text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-black/40 border border-white/[0.06] mb-5">
          {(
            [
              { id: "login", label: "WebView Login", icon: Globe },
              { id: "cookie", label: "Single Cookie", icon: KeyRound },
              { id: "bulk", label: "Bulk Cookies", icon: Layers },
              { id: "ram", label: "RAM Importer", icon: Download },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setTab(item.id);
                  setError(null);
                }}
                className={`py-2 px-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${
                  active
                    ? "bg-violet-600/30 text-white border border-violet-400/35"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {tab === "login" && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-white/[0.025] border border-white/[0.06] text-xs text-zinc-300 leading-relaxed">
              Opens a clean, isolated <strong>Windows WebView2</strong> sign-in window directly on{" "}
              <code className="text-violet-300">roblox.com/login</code> (no 300 MB Chromium download).
              Sign in normally — ObsidianRBX automatically captures your{" "}
              <code className="text-zinc-200">.ROBLOSECURITY</code> session once signed in.
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Assign Group</label>
              <input
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                placeholder="Default"
                className="obsidian-input w-full rounded-xl px-3.5 py-2 text-sm"
              />
            </div>

            {loginOpen ? (
              <div className="p-4 rounded-2xl bg-violet-500/12 border border-violet-400/30 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-violet-200">
                  <Loader2 className="w-4 h-4 animate-spin text-violet-300" />
                  <span>Waiting for Roblox sign-in inside the popup window...</span>
                </div>
                <button
                  onClick={handleCaptureNow}
                  disabled={busy}
                  className="btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium shrink-0"
                >
                  Capture Now
                </button>
              </div>
            ) : (
              <button
                onClick={handleOpenLogin}
                disabled={busy}
                className="btn-primary w-full rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-2"
              >
                <Globe className="w-4 h-4" />
                Open Interactive Roblox Login Window
              </button>
            )}
          </div>
        )}

        {tab === "cookie" && (
          <form onSubmit={handleAddCookie} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Group</label>
                <input
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Alias (Optional)</label>
                <input
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="e.g. Main / Farmer #1"
                  className="obsidian-input w-full rounded-xl px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">.ROBLOSECURITY Cookie</label>
              <textarea
                rows={4}
                value={cookie}
                onChange={(e) => setCookie(e.target.value)}
                placeholder="_|WARNING:-DO-NOT-SHARE-THIS..."
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono resize-none"
                required
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="btn-primary w-full rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              {busy ? "Verifying with Roblox..." : "Verify & Add Account"}
            </button>
          </form>
        )}

        {tab === "bulk" && (
          <form onSubmit={handleBulkAdd} className="space-y-3.5">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Target Group</label>
              <input
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                className="obsidian-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                One cookie per line (supports raw cookie or user:pass:cookie)
              </label>
              <textarea
                rows={6}
                value={bulkCookies}
                onChange={(e) => setBulkCookies(e.target.value)}
                placeholder="_|WARNING:-DO-NOT-SHARE-THIS...\n_|WARNING:-DO-NOT-SHARE-THIS..."
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono resize-none"
                required
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="btn-primary w-full rounded-xl py-2.5 text-sm font-medium"
            >
              {busy ? "Validating & Importing..." : "Import All Cookies"}
            </button>
          </form>
        )}

        {tab === "ram" && (
          <form onSubmit={handleImportRam} className="space-y-3.5">
            <div className="p-3.5 rounded-2xl bg-violet-500/8 border border-violet-400/20 text-xs text-zinc-300 leading-relaxed">
              Directly decrypts legacy <strong>Roblox Account Manager</strong>{" "}
              <code className="text-violet-300">AccountData.json</code> vaults in pure Rust
              (supports Windows DPAPI, libsodium Argon2i+SecretBox password vaults, and plaintext
              JSON) without touching your original RAM folder.
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Legacy AccountData.json Path
              </label>
              <div className="flex gap-2">
                <input
                  value={ramPath}
                  onChange={(e) => setRamPath(e.target.value)}
                  placeholder="C:\Users\...\RAM\AccountData.json"
                  className="obsidian-input flex-1 rounded-xl px-3 py-2 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={handleBrowseRam}
                  className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Browse
                </button>
              </div>
            </div>

            {ramNeedsPassword && (
              <div>
                <label className="block text-xs text-amber-300 mb-1">
                  Legacy RAM Vault Password (Required)
                </label>
                <input
                  type="password"
                  value={ramPassword}
                  onChange={(e) => setRamPassword(e.target.value)}
                  placeholder="Enter your legacy RAM password..."
                  className="obsidian-input w-full rounded-xl px-3.5 py-2 text-sm"
                  required
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-primary w-full rounded-xl py-2.5 text-sm font-medium flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              {busy ? "Decrypting & Migrating..." : "Decrypt & Import Into ObsidianRBX"}
            </button>
          </form>
        )}

        {error && (
          <div className="mt-4 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
            {error}
          </div>
        )}
      </div>
    </div>
  );
};
