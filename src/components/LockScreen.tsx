import React, { useState } from "react";
import { Lock, KeyRound, Fingerprint, ArrowRight } from "lucide-react";
import type { VaultMode, VaultStatus } from "../types";
import { ObsidianLogoSvg, VaultCrystalSvg } from "./ObsidianIcons";

interface Props {
  status: VaultStatus;
  onInit: (mode: VaultMode, password: string | null) => Promise<void>;
  onUnlock: (password: string | null) => Promise<void>;
}

export const LockScreen: React.FC<Props> = ({ status, onInit, onUnlock }) => {
  const [selectedMode, setSelectedMode] = useState<VaultMode>("dpapi");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleInit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (selectedMode === "password") {
      if (password.length < 4) {
        setError("Master password must be at least 4 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }
    setBusy(true);
    try {
      await onInit(selectedMode, selectedMode === "password" ? password : null);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onUnlock(status.mode === "password" ? password : null);
      setPassword("");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-6 relative overflow-hidden">
      {/* Ambient Obsidian Glow Orbs */}
      <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[620px] h-[340px] rounded-full bg-violet-600/20 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-32 right-10 w-[420px] h-[280px] rounded-full bg-indigo-500/12 blur-[110px]" />

      <div className="glass-panel rounded-3xl w-full max-w-md p-8 relative z-10">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-violet-500/20 via-indigo-500/15 to-sky-500/15 border border-violet-400/30 flex items-center justify-center shadow-lg shadow-violet-950/60 mb-4">
            <VaultCrystalSvg className="w-10 h-10" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-500/12 border border-violet-400/20 text-[11px] font-medium text-violet-300 mb-2">
            <ObsidianLogoSvg className="w-3.5 h-3.5" />
            OBSIDIANRBX VAULT
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            {status.exists ? "Unlock Your Vault" : "Create Encrypted Vault"}
          </h1>
          <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed">
            {status.exists
              ? "Cookies stay encrypted at rest and zeroized in memory when locked."
              : "Choose how ObsidianRBX protects your Roblox cookies on this PC."}
          </p>
        </div>

        {!status.exists ? (
          <form onSubmit={handleInit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={() => setSelectedMode("dpapi")}
                className={`text-left p-4 rounded-2xl border transition-all ${
                  selectedMode === "dpapi"
                    ? "bg-violet-500/14 border-violet-400/60 shadow-lg shadow-violet-950/40"
                    : "bg-white/[0.02] border-white/8 hover:border-white/15"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-violet-500/15 text-violet-300">
                    <Fingerprint className="w-5 h-5" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm text-white">
                        Windows User Vault (DPAPI)
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">
                        Seamless
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-1">
                      Strict <code className="text-zinc-300">CurrentUser</code> DPAPI encryption.
                      Auto-unlocks for your Windows account only.
                    </p>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSelectedMode("password")}
                className={`text-left p-4 rounded-2xl border transition-all ${
                  selectedMode === "password"
                    ? "bg-violet-500/14 border-violet-400/60 shadow-lg shadow-violet-950/40"
                    : "bg-white/[0.02] border-white/8 hover:border-white/15"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-300">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm text-white">
                        Master Password (Argon2id + XChaCha20)
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-violet-500/15 text-violet-300 border border-violet-400/20">
                        Max Security
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-1">
                      Requires your master password on launch. Portable & resistant to offline cracking.
                    </p>
                  </div>
                </div>
              </button>
            </div>

            {selectedMode === "password" && (
              <div className="space-y-2.5 pt-1">
                <input
                  type="password"
                  placeholder="Create master password (4+ chars)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="obsidian-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  autoFocus
                />
                <input
                  type="password"
                  placeholder="Confirm master password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="obsidian-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>
            )}

            {error && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-primary w-full rounded-xl py-3 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <span>{busy ? "Initializing Vault..." : "Initialize ObsidianRBX Vault"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {status.ramDetectedPath && (
              <p className="text-[11px] text-center text-zinc-400 pt-1">
                Legacy RAM vault detected — you can one-click import your accounts right after setup.
              </p>
            )}
          </form>
        ) : (
          <form onSubmit={handleUnlock} className="space-y-4">
            {status.mode === "password" ? (
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  Master Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter master password..."
                    className="obsidian-input w-full rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                    autoFocus
                  />
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/8 text-xs text-zinc-300 flex items-center gap-2.5">
                <Fingerprint className="w-4 h-4 text-violet-300 shrink-0" />
                <span>Protected with Windows CurrentUser DPAPI</span>
              </div>
            )}

            {error && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-primary w-full rounded-xl py-3 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Lock className="w-4 h-4" />
              <span>{busy ? "Decrypting Vault..." : "Unlock Vault"}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
