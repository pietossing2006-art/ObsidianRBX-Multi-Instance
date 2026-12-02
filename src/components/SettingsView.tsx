import React, { useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Shield,
  Save,
  KeyRound,
  Fingerprint,
  Download,
  CheckCircle2,
  RefreshCw,
  FolderOpen,
} from "lucide-react";
import { api } from "../api";
import type {
  AppSettings,
  SystemProtectionStatus,
  UpdateCheckResult,
  VaultMode,
  VaultStatus,
} from "../types";
import { UpdateOrbitSvg } from "./ObsidianIcons";

interface Props {
  settings: AppSettings;
  vaultStatus: VaultStatus | null;
  protection: SystemProtectionStatus | null;
  lastUpdateCheck: UpdateCheckResult | null;
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onVaultStatusChanged: (v: VaultStatus) => void;
  onOpenRamImporter: () => void;
  onCheckUpdates: (sourceOverride?: string) => Promise<UpdateCheckResult | null>;
  onOpenUpdateModal: () => void;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const SettingsView: React.FC<Props> = ({
  settings,
  vaultStatus,
  protection,
  lastUpdateCheck,
  onSaveSettings,
  onVaultStatusChanged,
  onOpenRamImporter,
  onCheckUpdates,
  onOpenUpdateModal,
  onToast,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [newMode, setNewMode] = useState<VaultMode>(vaultStatus?.mode ?? "dpapi");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCheckUpdateNow = async () => {
    setCheckingUpdate(true);
    try {
      // Save updateSource first if modified
      if (
        draft.updateSource !== settings.updateSource ||
        draft.updateChannel !== settings.updateChannel ||
        draft.autoCheckUpdates !== settings.autoCheckUpdates
      ) {
        await onSaveSettings(draft);
      }
      const res = await onCheckUpdates(draft.updateSource);
      if (res?.updateAvailable) {
        onOpenUpdateModal();
      } else if (res?.status === "up_to_date") {
        onToast("success", "Up to Date", res.message ?? "Running the latest ObsidianRBX version.");
      } else if (res?.status === "not_configured") {
        onToast("info", "Update Source Needed", res.message ?? undefined);
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallLocalPackage = async () => {
    const picked = await openDialog({
      multiple: false,
      title: "Select Local ObsidianRBX Update (.exe)",
      filters: [{ name: "ObsidianRBX Executable", extensions: ["exe"] }],
    });
    if (typeof picked === "string") {
      setBusy(true);
      try {
        await api.applyLocalUpdatePackage(picked);
      } catch (err) {
        onToast("error", "Local update failed", String(err));
      } finally {
        setBusy(false);
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSaveSettings(draft);
      onToast("success", "Settings Saved", "Applied system & launcher preferences.");
    } catch (err) {
      onToast("error", "Failed to save settings", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleChangeEncryption = async () => {
    setBusy(true);
    try {
      const updated = await api.changeVaultEncryption(
        newMode,
        newMode === "password" ? newPassword : null
      );
      setNewPassword("");
      onVaultStatusChanged(updated);
      onToast(
        "success",
        "Vault Encryption Updated",
        newMode === "password"
          ? "Re-encrypted vault with Argon2id + XChaCha20-Poly1305."
          : "Re-encrypted vault with Windows CurrentUser DPAPI."
      );
    } catch (err) {
      onToast("error", "Encryption change failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">Settings & Security</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Configure Win32 multi-instance protections, launcher timing, and vault cryptography.
        </p>
      </div>

      {/* Win32 & Launcher Preferences */}
      <form onSubmit={handleSave} className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
          Win32 Multi-Instance & Launch Behavior
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.multiRoblox}
              onChange={(e) => setDraft({ ...draft, multiRoblox: e.target.checked })}
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-semibold text-white">Enable Multi-Instance Roblox</div>
              <div className="text-[11px] text-zinc-400">
                Holds <code className="text-zinc-300">ROBLOX_singletonMutex</code> so multiple clients run side-by-side.
              </div>
              {protection?.multiRobloxError && (
                <div className="text-[11px] text-amber-300 mt-1">{protection.multiRobloxError}</div>
              )}
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.cookieLock773}
              onChange={(e) => setDraft({ ...draft, cookieLock773: e.target.checked })}
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-semibold text-white">Error 773 Cookie File Lock</div>
              <div className="text-[11px] text-zinc-400">
                Exclusively locks <code>RobloxCookies.dat</code> to prevent concurrent instance cookie clashes.
              </div>
              {protection?.cookieLock773Error && (
                <div className="text-[11px] text-amber-300 mt-1">{protection.cookieLock773Error}</div>
              )}
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoCloseLastProcess}
              onChange={(e) => setDraft({ ...draft, autoCloseLastProcess: e.target.checked })}
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-semibold text-white">Auto-Close Previous Client</div>
              <div className="text-[11px] text-zinc-400">
                Automatically closes an account&apos;s previous Roblox window when relaunching it.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.rememberWindowPositions}
              onChange={(e) =>
                setDraft({ ...draft, rememberWindowPositions: e.target.checked })
              }
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-semibold text-white">Restore Saved Window Positions</div>
              <div className="text-[11px] text-zinc-400">
                Moves each account&apos;s Roblox window back to its saved screen coordinates on launch.
              </div>
            </div>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">
              Batch Launch Delay (ms)
            </label>
            <input
              type="number"
              min={0}
              max={30000}
              step={250}
              value={draft.launchDelayMs}
              onChange={(e) => setDraft({ ...draft, launchDelayMs: Number(e.target.value) })}
              className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">
              Presence Refresh Interval (sec)
            </label>
            <input
              type="number"
              min={10}
              max={300}
              value={draft.presencePollSecs}
              onChange={(e) => setDraft({ ...draft, presencePollSecs: Number(e.target.value) })}
              className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">
              Idle Auto-Lock (min, 0 = Off)
            </label>
            <input
              type="number"
              min={0}
              max={240}
              value={draft.autoLockMinutes}
              onChange={(e) => setDraft({ ...draft, autoLockMinutes: Number(e.target.value) })}
              className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold flex items-center gap-2"
        >
          <Save className="w-3.5 h-3.5" />
          Save Settings
        </button>
      </form>

      {/* Vault Cryptography Management */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Shield className="w-4 h-4 text-violet-300" />
            <div>
              <div className="text-sm font-semibold text-white">Vault Encryption Mode</div>
              <div className="text-xs text-zinc-400 font-mono truncate max-w-xl">
                {vaultStatus?.vaultPath}
              </div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-400/20">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Active: {vaultStatus?.mode === "password" ? "Argon2id + XChaCha20" : "CurrentUser DPAPI"}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setNewMode("dpapi")}
            className={`p-3.5 rounded-xl border text-left flex items-center gap-3 ${
              newMode === "dpapi"
                ? "bg-violet-500/15 border-violet-400/50"
                : "bg-white/[0.02] border-white/[0.07]"
            }`}
          >
            <Fingerprint className="w-5 h-5 text-violet-300 shrink-0" />
            <div>
              <div className="text-xs font-semibold text-white">Windows CurrentUser DPAPI</div>
              <div className="text-[11px] text-zinc-400">Auto-unlocks for your Windows user</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setNewMode("password")}
            className={`p-3.5 rounded-xl border text-left flex items-center gap-3 ${
              newMode === "password"
                ? "bg-violet-500/15 border-violet-400/50"
                : "bg-white/[0.02] border-white/[0.07]"
            }`}
          >
            <KeyRound className="w-5 h-5 text-indigo-300 shrink-0" />
            <div>
              <div className="text-xs font-semibold text-white">Master Password (Argon2id)</div>
              <div className="text-[11px] text-zinc-400">Requires password on launch</div>
            </div>
          </button>
        </div>

        {newMode === "password" && (
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Enter new master password (4+ characters)..."
            className="obsidian-input w-full rounded-xl px-3.5 py-2 text-xs"
          />
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleChangeEncryption}
            disabled={busy || (newMode === "password" && newPassword.length < 4)}
            className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium disabled:opacity-40"
          >
            Re-Encrypt Vault Now
          </button>
          <button
            type="button"
            onClick={onOpenRamImporter}
            className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-violet-300" />
            Import Legacy RAM AccountData.json
          </button>
        </div>
      </div>

      {/* Software Updates & Auto-Updater */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <UpdateOrbitSvg className="w-5 h-5 text-sky-300" />
            <div>
              <div className="text-sm font-semibold text-white">
                Auto-Updater & Release Feed
              </div>
              <div className="text-xs text-zinc-400">
                Supports GitHub Releases (<code className="text-zinc-300">owner/repo</code>) or a custom HTTPS{" "}
                <code className="text-zinc-300">latest.json</code> manifest with SHA-256 verification.
              </div>
            </div>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-violet-500/15 text-violet-200 border border-violet-400/25 font-mono">
            Current: v{lastUpdateCheck?.currentVersion ?? "1.0.0"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-zinc-400 mb-1">
              Update Source (GitHub <code className="text-zinc-300">owner/repo</code> or HTTPS JSON Manifest)
            </label>
            <input
              value={draft.updateSource}
              onChange={(e) => setDraft({ ...draft, updateSource: e.target.value })}
              placeholder="e.g. yourname/ObsidianRBX or https://example.com/latest.json"
              className="obsidian-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Release Channel</label>
            <select
              value={draft.updateChannel}
              onChange={(e) => setDraft({ ...draft, updateChannel: e.target.value })}
              className="obsidian-input w-full rounded-xl px-3 py-2 text-xs"
            >
              <option value="stable" className="bg-[#12121b]">Stable Releases</option>
              <option value="prerelease" className="bg-[#12121b]">Stable + Pre-releases</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.autoCheckUpdates}
            onChange={(e) => setDraft({ ...draft, autoCheckUpdates: e.target.checked })}
            className="accent-violet-500"
          />
          Automatically check for updates when ObsidianRBX launches
        </label>

        {lastUpdateCheck && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center justify-between gap-3 ${
              lastUpdateCheck.updateAvailable
                ? "bg-violet-500/12 border-violet-400/30 text-violet-100"
                : "bg-white/[0.025] border-white/[0.06] text-zinc-300"
            }`}
          >
            <span>{lastUpdateCheck.message}</span>
            {lastUpdateCheck.updateAvailable && (
              <button
                type="button"
                onClick={onOpenUpdateModal}
                className="btn-primary rounded-lg px-3 py-1 text-[11px] font-semibold shrink-0"
              >
                Install v{lastUpdateCheck.latestVersion}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCheckUpdateNow}
            disabled={checkingUpdate}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
            {checkingUpdate ? "Checking Feed..." : "Check for Updates"}
          </button>
          <button
            type="button"
            onClick={handleInstallLocalPackage}
            disabled={busy}
            className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-violet-300" />
            Apply Local Update (.exe)
          </button>
        </div>
      </div>
    </div>
  );
};
