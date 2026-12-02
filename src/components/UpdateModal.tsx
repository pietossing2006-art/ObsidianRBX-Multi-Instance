import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { X, Download, ShieldCheck, ExternalLink, Loader2 } from "lucide-react";
import { api } from "../api";
import type { UpdateCheckResult, UpdateProgressEvent } from "../types";
import { ArrowRightSvg, UpdateOrbitSvg } from "./ObsidianIcons";

interface Props {
  update: UpdateCheckResult;
  onClose: () => void;
  onSkipVersion: (version: string) => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const UpdateModal: React.FC<Props> = ({ update, onClose, onSkipVersion, onToast }) => {
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unlisten = listen<UpdateProgressEvent>("updater://progress", (ev) => {
      setProgress(ev.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const handleInstall = async () => {
    if (!update.downloadUrl) {
      setError("Release does not include a downloadable Windows .exe asset.");
      return;
    }
    setError(null);
    setInstalling(true);
    try {
      await api.downloadAndInstallUpdate({
        downloadUrl: update.downloadUrl,
        assetName: update.assetName,
        assetKind: update.assetKind ?? "installer",
        expectedSha256: update.expectedSha256,
      });
    } catch (err) {
      const msg = String(err);
      setError(msg);
      onToast("error", "Update failed", msg);
      setInstalling(false);
    }
  };

  const sizeMb = update.assetSize ? `${(update.assetSize / 1_048_576).toFixed(2)} MB` : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-panel rounded-3xl w-full max-w-lg p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500/25 to-sky-500/20 border border-violet-400/35 flex items-center justify-center text-violet-300">
              <UpdateOrbitSvg className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {update.releaseName || `ObsidianRBX v${update.latestVersion}`}
              </h2>
              <div className="flex items-center gap-2 text-xs text-zinc-400 mt-0.5 font-mono">
                <span>v{update.currentVersion}</span>
                <ArrowRightSvg className="w-3.5 h-3.5 text-violet-300" />
                <span className="text-emerald-300 font-semibold">v{update.latestVersion}</span>
                {sizeMb && <span className="text-zinc-500">({sizeMb})</span>}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={installing}
            className="p-2 rounded-xl hover:bg-white/8 text-zinc-400 hover:text-white disabled:opacity-35"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Integrity & Package Metadata */}
        <div className="rounded-2xl p-3.5 bg-white/[0.03] border border-white/[0.07] space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-zinc-400">Package Type</span>
            <span className="text-zinc-200 font-medium">
              {update.assetKind === "installer"
                ? "ObsidianRBX Setup Installer"
                : "Atomic Portable Executable"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-zinc-400">SHA-256 Verification</span>
            {update.expectedSha256 ? (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-mono text-[11px]">
                <ShieldCheck className="w-3.5 h-3.5" />
                {update.expectedSha256.slice(0, 14)}...
              </span>
            ) : (
              <span className="text-zinc-400 text-[11px]">Computed on download (HTTPS)</span>
            )}
          </div>
        </div>

        {/* Release Notes */}
        {update.releaseNotes && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Release Notes
            </div>
            <div className="rounded-2xl bg-black/45 border border-white/[0.06] p-3.5 max-h-44 overflow-y-auto text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">
              {update.releaseNotes}
            </div>
          </div>
        )}

        {/* Live Download Progress */}
        {installing && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-violet-200 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {progress?.message ?? "Starting download..."}
              </span>
              <span className="font-mono text-zinc-300">{progress?.percent ?? 0}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-violet-500 via-indigo-400 to-sky-400 transition-all duration-200"
                style={{ width: `${progress?.percent ?? 4}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          {update.releasePageUrl ? (
            <a
              href={update.releasePageUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1.5"
            >
              View Release <ExternalLink className="w-3.5 h-3.5" />
            </a>
          ) : (
            <span className="text-[11px] text-zinc-500">Vault stays safely preserved</span>
          )}

          <div className="flex items-center gap-2">
            {update.latestVersion && (
              <button
                onClick={async () => {
                  if (update.latestVersion) {
                    await onSkipVersion(update.latestVersion);
                  }
                  onClose();
                }}
                disabled={installing}
                className="text-xs text-zinc-400 hover:text-zinc-200 px-2.5 py-2 disabled:opacity-40"
              >
                Skip Version
              </button>
            )}
            <button
              onClick={onClose}
              disabled={installing}
              className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium disabled:opacity-40"
            >
              Later
            </button>
            <button
              onClick={handleInstall}
              disabled={installing || !update.downloadUrl}
              className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              {installing ? "Updating..." : "Download & Install"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
