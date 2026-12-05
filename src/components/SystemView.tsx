import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Cpu,
  HardDrive,
  FolderOpen,
  ShieldCheck,
  ShieldAlert,
  Terminal,
  RefreshCw,
  FileDown,
  CheckCircle2,
  AlertTriangle,
  Copy,
} from "lucide-react";
import { api } from "../api";
import type {
  IntegrityReport,
  LogFileContent,
  SystemTelemetrySnapshot,
} from "../types";

interface Props {
  telemetry: SystemTelemetrySnapshot | null;
  onRefreshTelemetry: () => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

const FOLDERS = [
  { id: "", label: "Install Root" },
  { id: "vault", label: "vault\\" },
  { id: "config", label: "config\\" },
  { id: "logs", label: "logs\\" },
  { id: "backups", label: "backups\\" },
  { id: "themes", label: "themes\\" },
  { id: "docs", label: "docs\\" },
  { id: "diagnostics", label: "diagnostics\\" },
];

export const SystemView: React.FC<Props> = React.memo(({
  telemetry,
  onRefreshTelemetry,
  onToast,
}) => {
  const [activeLog, setActiveLog] = useState<"obsidian" | "watchdog" | "install">("obsidian");
  const [logData, setLogData] = useState<LogFileContent | null>(null);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [busy, setBusy] = useState(false);

  const loadLog = useCallback(async (name: string) => {
    try {
      setLogData(await api.readSystemLog(name, 200));
    } catch (err) {
      onToast("error", "Failed to read log", String(err));
    }
  }, [onToast]);

  const runIntegrityScan = useCallback(async () => {
    setBusy(true);
    try {
      const report = await api.verifyInstallIntegrity();
      setIntegrity(report);
    } catch (err) {
      onToast("error", "Integrity check failed", String(err));
    } finally {
      setBusy(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadLog(activeLog);
  }, [activeLog, loadLog]);

  useEffect(() => {
    runIntegrityScan();
  }, [runIntegrityScan]);

  const handleOpenFolder = async (sub: string) => {
    try {
      await api.openProgramFolder(sub || undefined);
    } catch (err) {
      onToast("error", "Could not open folder", String(err));
    }
  };

  const handleExportDiagnostics = async () => {
    setBusy(true);
    try {
      const res = await api.exportDiagnosticsBundle();
      onToast(
        "success",
        "Diagnostics Bundle Exported",
        `${res.path} (${(res.sizeBytes / 1024).toFixed(1)} KB — sanitized, zero cookies)`
      );
    } catch (err) {
      onToast("error", "Export failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  const { totalGb, usedGb } = useMemo(() => {
    if (!telemetry) return { totalGb: "—", usedGb: "—" };
    return {
      totalGb: (telemetry.systemRamTotalMb / 1024).toFixed(1),
      usedGb: ((telemetry.systemRamTotalMb - telemetry.systemRamAvailMb) / 1024).toFixed(1),
    };
  }, [telemetry]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            System, Integrity & Logs
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Inspect native DLL modules, companion CLI tooling, SHA-256 package integrity, and live program logs.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={async () => {
              await Promise.all([
                onRefreshTelemetry(),
                loadLog(activeLog),
                runIntegrityScan(),
              ]);
              onToast("info", "System Diagnostics Refreshed");
            }}
            disabled={busy}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            onClick={handleExportDiagnostics}
            disabled={busy}
            className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold flex items-center gap-2"
          >
            <FileDown className="w-3.5 h-3.5" />
            Export Diagnostics Bundle
          </button>
        </div>
      </div>

      {/* Telemetry KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Native Guard DLL</span>
            {telemetry?.guardDllLoaded ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-400" />
            )}
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-lg font-semibold text-white">
              {telemetry?.guardDllLoaded ? "Loaded" : "Fallback"}
            </span>
            {telemetry?.guardDllVersion && (
              <span className="text-xs font-mono text-emerald-300">
                v{telemetry.guardDllVersion}
              </span>
            )}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1 font-mono truncate">
            native\obsidian_guard.dll
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Host Memory & CPU</span>
            <Cpu className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-lg font-semibold text-white font-mono">
              {usedGb} / {totalGb} GB
            </span>
            <span className="text-xs text-zinc-400 font-mono">
              ({telemetry?.systemRamUsedPct ?? 0}%)
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-white/10 mt-2 overflow-hidden">
            <div
              className="h-full bg-accent-gradient transition-all"
              style={{ width: `${telemetry?.systemRamUsedPct ?? 0}%` }}
            />
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Installation Footprint</span>
            <HardDrive className="w-4 h-4 text-accent" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-lg font-semibold text-white font-mono">
              {telemetry ? `${telemetry.installedTotalMb.toFixed(1)} MB` : "—"}
            </span>
            <span className="text-xs text-zinc-400">
              {telemetry?.installedFileCount ?? 0} files
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            Mode: <span className="text-zinc-300 capitalize">{telemetry?.installMode ?? "—"}</span>
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Companion CLI Tool</span>
            <Terminal className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-lg font-semibold text-white">
              {telemetry?.cliPresent ? "Installed" : "Not Found"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 mt-1">
            <span className="text-[11px] text-zinc-500 font-mono truncate">
              bin\obsidian-cli.exe
            </span>
            <button
              type="button"
              onClick={() => {
                const cmd = `"${telemetry?.installRoot ?? ""}\\bin\\obsidian-cli.exe" doctor`;
                navigator.clipboard.writeText(cmd).catch(() => {});
                onToast("info", "Copied CLI Doctor command", cmd);
              }}
              className="text-zinc-400 hover:text-white"
              title="Copy CLI command"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Program Folders Explorer Strip */}
      <div className="glass-panel rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">Installed Program Directories</h2>
          </div>
          <span className="text-[11px] text-zinc-500 font-mono truncate max-w-xl">
            {telemetry?.installRoot}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {FOLDERS.map((f) => (
            <button
              key={f.id || "root"}
              type="button"
              onClick={() => handleOpenFolder(f.id)}
              className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-mono flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-300/85" />
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Two-column: Integrity Manifest + Live Logs */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* SHA-256 Package Integrity */}
        <div className="xl:col-span-5 glass-panel rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">SHA-256 Package Integrity</h3>
            </div>
            {integrity?.manifestPresent && (
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded-full border ${
                  integrity.issueCount === 0
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/25"
                    : "bg-amber-500/15 text-amber-300 border-amber-400/25"
                }`}
              >
                {integrity.verifiedCount} OK • {integrity.issueCount} Issue(s)
              </span>
            )}
          </div>

          {!integrity?.manifestPresent ? (
            <div className="rounded-xl p-4 bg-white/[0.02] border border-white/[0.06] text-xs text-zinc-400">
              <code>integrity-manifest.json</code> is generated when installed via{" "}
              <code className="text-zinc-200">ObsidianRBX-Setup.exe</code>.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {integrity.files.map((f) => (
                <div
                  key={f.path}
                  className="rounded-xl px-3 py-2 bg-white/[0.025] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {f.status === "verified" ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    <span className="font-mono text-[11px] text-zinc-200 truncate">{f.path}</span>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                    {f.actualShort ?? f.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Log Viewer */}
        <div className="xl:col-span-7 glass-panel rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">Live Program Logs</h3>
            </div>
            <div className="flex items-center gap-1.5">
              {(["obsidian", "watchdog", "install"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveLog(tab)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition ${
                    activeLog === tab
                      ? "accent-tab-active"
                      : "bg-white/[0.02] text-zinc-400 border-white/[0.07] hover:text-zinc-200"
                  }`}
                >
                  {tab}.log
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-black/55 border border-white/[0.07] p-3.5 h-72 overflow-y-auto font-mono text-[11px] leading-relaxed text-zinc-300 space-y-1">
            {!logData || logData.lines.length === 0 ? (
              <div className="text-zinc-500 py-10 text-center">
                No entries recorded in {activeLog}.log yet.
              </div>
            ) : (
              logData.lines.map((line, i) => (
                <div key={i} className="break-all">
                  {line}
                </div>
              ))
            )}
          </div>
          {logData && (
            <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
              <span className="truncate">{logData.path}</span>
              <span className="shrink-0">{(logData.sizeBytes / 1024).toFixed(1)} KB</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
