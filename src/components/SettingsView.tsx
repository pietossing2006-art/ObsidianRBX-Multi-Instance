import React, { useEffect, useState } from "react";
import {
  Shield,
  Save,
  KeyRound,
  Fingerprint,
  Download,
  CheckCircle2,
  RefreshCw,
  Power,
  Keyboard,
  ShieldCheck,
  Palette,
  Volume2,
} from "lucide-react";
import { api } from "../api";
import type {
  AppSettings,
  SystemProtectionStatus,
  ThemeDescriptor,
  UpdateCheckResult,
  VaultMode,
  VaultStatus,
} from "../types";
import { UpdateOrbitSvg } from "./ObsidianIcons";

interface Props {
  appVersion: string;
  settings: AppSettings;
  themes: ThemeDescriptor[];
  vaultStatus: VaultStatus | null;
  protection: SystemProtectionStatus | null;
  lastUpdateCheck: UpdateCheckResult | null;
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onQuickSelectTheme: (themeId: string) => Promise<void>;
  onVaultStatusChanged: (v: VaultStatus) => void;
  onOpenRamImporter: () => void;
  onCheckUpdates: () => Promise<UpdateCheckResult | null>;
  onOpenUpdateModal: () => void;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const SettingsView: React.FC<Props> = ({
  appVersion,
  settings,
  themes,
  vaultStatus,
  protection,
  lastUpdateCheck,
  onSaveSettings,
  onQuickSelectTheme,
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

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleCheckUpdateNow = async () => {
    setCheckingUpdate(true);
    try {
      if (draft.updateChannel !== settings.updateChannel) {
        await onSaveSettings(draft);
      }
      const res = await onCheckUpdates();
      if (res?.updateAvailable) {
        onOpenUpdateModal();
      } else if (res?.status === "up_to_date") {
        onToast("success", "Up to Date", res.message ?? "Running the latest GitHub release.");
      }
    } finally {
      setCheckingUpdate(false);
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

        {/* System Tray & Global Tile Hotkey */}
        <div className="pt-3 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <Keyboard className="w-3.5 h-3.5 text-sky-400" />
            System Tray & Global Hotkey
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.minimizeToTray}
                onChange={(e) => setDraft({ ...draft, minimizeToTray: e.target.checked })}
                className="mt-0.5 accent-violet-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Minimize to System Tray on Close</div>
                <div className="text-[11px] text-zinc-400">
                  Keeps Watchdog, Error 773 lock, and Multi-Instance running quietly when clicking X. Right-click the tray icon to Quit.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.enableGlobalTileHotkey}
                onChange={(e) =>
                  setDraft({ ...draft, enableGlobalTileHotkey: e.target.checked })
                }
                className="mt-0.5 accent-violet-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Global Auto-Tile Hotkey</div>
                <div className="text-[11px] text-zinc-400">
                  Press your hotkey anywhere in Windows to snap all active Roblox clients into a clean grid.
                </div>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56">
              <label className="block text-[11px] text-zinc-400 mb-1">Tile Shortcut</label>
              <input
                value={draft.tileHotkey}
                disabled={!draft.enableGlobalTileHotkey}
                onChange={(e) => setDraft({ ...draft, tileHotkey: e.target.value })}
                placeholder="Ctrl+Shift+T"
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono disabled:opacity-45"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {["Ctrl+Shift+T", "Alt+Shift+T", "Ctrl+Alt+T"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={!draft.enableGlobalTileHotkey}
                  onClick={() => setDraft({ ...draft, tileHotkey: preset })}
                  className={`rounded-lg px-2.5 py-2 text-[11px] font-mono border transition disabled:opacity-40 ${
                    draft.tileHotkey === preset
                      ? "bg-violet-500/20 border-violet-400/45 text-violet-200"
                      : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Crash & Disconnect Auto-Rejoin Watchdog */}
        <div className="pt-3 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Crash & Disconnect Auto-Rejoin Watchdog
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.watchdog.enabled}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: { ...draft.watchdog, enabled: e.target.checked },
                  })
                }
                className="mt-0.5 accent-emerald-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Enable Auto-Rejoin Watchdog</div>
                <div className="text-[11px] text-zinc-400">
                  Native Rust supervisor that tails Roblox logs (zero handle.bin) and automatically relaunches dropped sessions.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.watchdog.relaunchOnCrash}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: { ...draft.watchdog, relaunchOnCrash: e.target.checked },
                  })
                }
                className="mt-0.5 accent-violet-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Relaunch on Process Crash</div>
                <div className="text-[11px] text-zinc-400">
                  Rejoins automatically if a watched RobloxPlayerBeta.exe process vanishes unexpectedly.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.watchdog.relaunchOnDisconnect}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: { ...draft.watchdog, relaunchOnDisconnect: e.target.checked },
                  })
                }
                className="mt-0.5 accent-violet-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Relaunch on Kick / Error 277 / 279</div>
                <div className="text-[11px] text-zinc-400">
                  Detects disconnect prompts & idle timeouts directly from Roblox client logs and reconnects.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.watchdog.relaunchOnHomeApp}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: { ...draft.watchdog, relaunchOnHomeApp: e.target.checked },
                  })
                }
                className="mt-0.5 accent-violet-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Relaunch on Home App Fallback</div>
                <div className="text-[11px] text-zinc-400">
                  Rejoins when a client gets dropped back to the Roblox Lua Home menu instead of staying in-game.
                </div>
              </div>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Disconnect Grace (sec)
              </label>
              <input
                type="number"
                min={5}
                max={300}
                value={draft.watchdog.disconnectTimeoutSecs}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: {
                      ...draft.watchdog,
                      disconnectTimeoutSecs: Number(e.target.value),
                    },
                  })
                }
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Relaunch Cooldown (sec)
              </label>
              <input
                type="number"
                min={5}
                max={300}
                value={draft.watchdog.relaunchCooldownSecs}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: {
                      ...draft.watchdog,
                      relaunchCooldownSecs: Number(e.target.value),
                    },
                  })
                }
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Max Retries (0 = Unlimited)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={draft.watchdog.maxRetries}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    watchdog: {
                      ...draft.watchdog,
                      maxRetries: Number(e.target.value),
                    },
                  })
                }
                className="obsidian-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        {/* Studio Theme & Audio Feedback */}
        <div className="pt-3 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <Palette className="w-3.5 h-3.5 text-violet-400" />
            Studio Appearance & Audio Cues
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {themes.map((th) => {
              const active = (draft.themeId || "obsidian-amethyst") === th.id;
              return (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => {
                    setDraft({ ...draft, themeId: th.id });
                    onQuickSelectTheme(th.id);
                  }}
                  className={`p-3.5 rounded-xl border text-left transition space-y-2 ${
                    active
                      ? "bg-white/[0.08] border-white/35 shadow-lg"
                      : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">{th.name}</span>
                    <div className="flex items-center gap-1">
                      <span
                        className="w-3 h-3 rounded-full border border-white/25"
                        style={{ backgroundColor: th.accentPrimary }}
                      />
                      <span
                        className="w-3 h-3 rounded-full border border-white/25"
                        style={{ backgroundColor: th.accentSecondary }}
                      />
                    </div>
                  </div>
                  <div className="text-[10.5px] text-zinc-400 leading-snug">{th.description}</div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06]">
            <label className="flex items-start gap-3 cursor-pointer flex-1">
              <input
                type="checkbox"
                checked={draft.enableSoundEffects}
                onChange={(e) =>
                  setDraft({ ...draft, enableSoundEffects: e.target.checked })
                }
                className="mt-0.5 accent-violet-500"
              />
              <div>
                <div className="text-xs font-semibold text-white">Native Audio Notification Chimes</div>
                <div className="text-[11px] text-zinc-400">
                  Plays subtle chimes from <code>sounds\</code> when launching squads or when Watchdog auto-rejoins a session.
                </div>
              </div>
            </label>
            <button
              type="button"
              onClick={() => api.playUiSound("launch")}
              className="btn-secondary rounded-lg px-3 py-1.5 text-xs font-medium flex items-center gap-1.5"
            >
              <Volume2 className="w-3.5 h-3.5 text-sky-300" />
              Test Chime
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="submit"
            disabled={busy}
            className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold flex items-center gap-2"
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>

          <button
            type="button"
            onClick={() => api.quitApplication()}
            className="rounded-xl px-4 py-2.5 text-xs font-medium bg-rose-500/12 hover:bg-rose-500/20 text-rose-300 border border-rose-400/25 flex items-center gap-2 transition"
          >
            <Power className="w-3.5 h-3.5" />
            Quit ObsidianRBX Completely
          </button>
        </div>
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

      {/* GitHub Auto-Updater */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <UpdateOrbitSvg className="w-5 h-5 text-sky-300" />
            <div>
              <div className="text-sm font-semibold text-white">
                GitHub Auto-Updater
              </div>
              <div className="text-xs text-zinc-400">
                Locked to official GitHub Releases:{" "}
                <code className="text-violet-300">pietossing2006-art/ObsidianRBX-Multi-Instance</code>
              </div>
            </div>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-violet-500/15 text-violet-200 border border-violet-400/25 font-mono">
            Current: v{lastUpdateCheck?.currentVersion ?? appVersion}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-400/20 rounded-xl px-3 py-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Auto-check and update popup on launch is always enabled</span>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-zinc-400">Channel:</label>
            <select
              value={draft.updateChannel}
              onChange={(e) => setDraft({ ...draft, updateChannel: e.target.value })}
              className="obsidian-input rounded-xl px-3 py-1.5 text-xs"
            >
              <option value="stable" className="bg-[#12121b]">Stable Releases</option>
              <option value="prerelease" className="bg-[#12121b]">Stable + Pre-releases</option>
            </select>
          </div>
        </div>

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

        <div>
          <button
            type="button"
            onClick={handleCheckUpdateNow}
            disabled={checkingUpdate}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
            {checkingUpdate ? "Checking GitHub..." : "Check GitHub for Updates"}
          </button>
        </div>
      </div>
    </div>
  );
};
