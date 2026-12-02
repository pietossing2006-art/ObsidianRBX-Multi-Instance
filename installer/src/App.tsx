import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Minus,
  X,
  ShieldCheck,
  FolderOpen,
  Monitor,
  LayoutGrid,
  Settings2,
  Power,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Rocket,
  Trash2,
  HardDrive,
  Cpu,
  Gamepad2,
  AlertTriangle,
  Download,
} from "lucide-react";
import { ObsidianCrystal } from "./components/ObsidianCrystal";
import { ArrowRightSvg, CheckSvg, ObsidianLogoSvg } from "./components/ObsidianIcons";

interface PreflightInfo {
  appName: string;
  version: string;
  defaultInstallDir: string;
  existingInstallDir: string | null;
  existingVersion: string | null;
  uninstallMode: boolean;
  webview2Version: string | null;
  robloxDetected: boolean;
  legacyRamDetected: boolean;
  payloadRawBytes: number;
  payloadGzBytes: number;
  payloadSha256Short: string;
  freeDiskMb: number;
}

interface ProgressEvent {
  step: string;
  percent: number;
  detail: string;
  logLine: string;
}

interface InstallSummary {
  installDir: string;
  exePath: string;
  installedBytes: number;
  sha256Verified: boolean;
  shortcutsCreated: string[];
  registeredInWindows: boolean;
}

interface UninstallSummary {
  removedDir: string;
  vaultWiped: boolean;
  itemsRemoved: string[];
}

type Stage = "welcome" | "configure" | "installing" | "done" | "uninstall" | "uninstalled";

const STEPS = [
  { id: "welcome", num: "01", label: "System Pre-Flight" },
  { id: "configure", num: "02", label: "Customize Setup" },
  { id: "installing", num: "03", label: "Verify & Deploy" },
  { id: "done", num: "04", label: "Launch Ready" },
];

export default function App() {
  const [preflight, setPreflight] = useState<PreflightInfo | null>(null);
  const [stage, setStage] = useState<Stage>("welcome");

  const [installDir, setInstallDir] = useState("");
  const [desktopShortcut, setDesktopShortcut] = useState(true);
  const [startMenuShortcut, setStartMenuShortcut] = useState(true);
  const [registerUninstall, setRegisterUninstall] = useState(true);
  const [startWithWindows, setStartWithWindows] = useState(false);

  const [wipeVault, setWipeVault] = useState(false);

  const [progress, setProgress] = useState(0);
  const [stepTitle, setStepTitle] = useState("Initializing...");
  const [stepDetail, setStepDetail] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [summary, setSummary] = useState<InstallSummary | null>(null);
  const [uninstallSummary, setUninstallSummary] = useState<UninstallSummary | null>(null);

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const appWindow = getCurrentWindow();

  useEffect(() => {
    invoke<PreflightInfo>("get_preflight").then((info) => {
      setPreflight(info);
      setInstallDir(info.defaultInstallDir);
      if (info.uninstallMode) {
        setStage("uninstall");
      }
    });

    const unlistenPromise = listen<ProgressEvent>("installer://progress", (event) => {
      const p = event.payload;
      setProgress(p.percent);
      setStepTitle(p.step);
      setStepDetail(p.detail);
      setLogs((prev) => [...prev, p.logLine]);
    });

    return () => {
      unlistenPromise.then((u) => u());
    };
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  const handleBrowse = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "Select ObsidianRBX Installation Folder",
    });
    if (typeof selected === "string" && selected.trim()) {
      const normalized = selected.toLowerCase().endsWith("obsidianrbx")
        ? selected
        : `${selected.replace(/[\\/]$/, "")}\\ObsidianRBX`;
      setInstallDir(normalized);
    }
  };

  const handleRunInstall = async () => {
    setError(null);
    setLogs([]);
    setProgress(4);
    setStepTitle("Starting installation...");
    setStepDetail("");
    setStage("installing");

    try {
      const res = await invoke<InstallSummary>("start_install", {
        options: {
          installDir,
          createDesktopShortcut: desktopShortcut,
          createStartMenuShortcut: startMenuShortcut,
          registerUninstall,
          startWithWindows,
        },
      });
      setSummary(res);
      window.setTimeout(() => setStage("done"), 450);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleRunUninstall = async () => {
    setError(null);
    setLogs([]);
    setProgress(10);
    setStepTitle("Removing ObsidianRBX...");
    setStepDetail("");
    setStage("installing");

    try {
      const res = await invoke<UninstallSummary>("start_uninstall", {
        wipeVault,
      });
      setUninstallSummary(res);
      window.setTimeout(() => setStage("uninstalled"), 450);
    } catch (err) {
      setError(String(err));
    }
  };

  const crystalMode: 0 | 1 | 2 | 3 =
    stage === "installing"
      ? 1
      : stage === "done"
      ? 2
      : stage === "uninstall" || stage === "uninstalled"
      ? 3
      : 0;

  const stepIdx =
    stage === "welcome" ? 0 : stage === "configure" ? 1 : stage === "installing" ? 2 : 3;

  const rawMb = preflight ? (preflight.payloadRawBytes / 1_048_576).toFixed(2) : "—";
  const gzMb = preflight ? (preflight.payloadGzBytes / 1_048_576).toFixed(2) : "—";
  const freeGb = preflight ? (preflight.freeDiskMb / 1024).toFixed(1) : "—";

  return (
    <div className="setup-shell h-screen w-screen flex flex-col overflow-hidden rounded-none">
      {/* Custom Frameless Titlebar */}
      <div
        data-tauri-drag-region
        className="h-11 px-4 flex items-center justify-between border-b border-white/[0.07] bg-black/30 shrink-0"
      >
        <div data-tauri-drag-region className="flex items-center gap-2.5 pointer-events-none">
          <div className="w-6 h-6 rounded-lg bg-[#12111d] border border-violet-400/30 flex items-center justify-center shadow-md shadow-violet-950/60 p-0.5">
            <ObsidianLogoSvg className="w-full h-full" />
          </div>
          <span className="text-xs font-semibold tracking-wide text-white">
            OBSIDIANRBX SETUP
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-400/25 font-mono">
            v{preflight?.version ?? "1.0.0"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => appWindow.minimize()}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/8 transition-colors"
            title="Minimize"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => appWindow.close()}
            disabled={stage === "installing" && !error}
            className="w-8 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-500/80 transition-colors disabled:opacity-30"
            title="Close"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Obsidian Showcase & Step Rail */}
        <aside className="w-[290px] shrink-0 border-r border-white/[0.07] bg-black/25 p-5 flex flex-col justify-between">
          <div>
            <ObsidianCrystal mode={crystalMode} progress={progress} />

            {/* Stepper */}
            {stage !== "uninstall" && stage !== "uninstalled" ? (
              <div className="mt-3 space-y-2.5 px-1">
                {STEPS.map((s, idx) => {
                  const done = idx < stepIdx || stage === "done";
                  const active = idx === stepIdx && stage !== "done";
                  return (
                    <div key={s.id} className="flex items-center gap-3">
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-mono font-bold border transition-all ${
                          done
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/40"
                            : active
                            ? "bg-violet-500/25 text-white border-violet-400/60 shadow-[0_0_12px_rgba(139,92,246,0.5)]"
                            : "bg-white/[0.03] text-zinc-600 border-white/[0.07]"
                        }`}
                      >
                        {done ? <CheckSvg className="w-3.5 h-3.5" /> : s.num}
                      </div>
                      <span
                        className={`text-xs font-medium ${
                          active ? "text-white" : done ? "text-zinc-300" : "text-zinc-500"
                        }`}
                      >
                        {s.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mt-4 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 leading-relaxed">
                <strong>Clean Removal Mode</strong>
                <div className="text-[11px] text-rose-300/80 mt-1">
                  Safely removes ObsidianRBX binaries, shortcuts, and Windows registry entries.
                </div>
              </div>
            )}
          </div>

          {/* Embedded Payload Telemetry Footer */}
          <div className="glass-box rounded-2xl p-3 space-y-1.5 text-[10.5px]">
            <div className="flex items-center justify-between text-zinc-400">
              <span>Embedded Payload</span>
              <span className="font-mono text-zinc-200 inline-flex items-center gap-1">
                {gzMb} MB
                <ArrowRightSvg className="w-3 h-3 text-violet-300" />
                {rawMb} MB
              </span>
            </div>
            <div className="flex items-center justify-between text-zinc-400">
              <span>SHA-256 Digest</span>
              <span className="font-mono text-violet-300">
                {preflight?.payloadSha256Short ?? "..."}...
              </span>
            </div>
          </div>
        </aside>

        {/* Right Interactive Stage */}
        <main className="flex-1 p-7 flex flex-col justify-between overflow-hidden">
          {/* STAGE 1: WELCOME & PRE-FLIGHT */}
          {stage === "welcome" && (
            <>
              <div className="space-y-5">
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-500/12 border border-violet-400/25 text-[11px] font-medium text-violet-300 mb-3">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    NATIVE RUST • ZERO BLOAT • PER-USER INSTALL
                  </div>
                  <h1 className="text-3xl font-bold tracking-tight text-white">
                    {preflight?.existingInstallDir
                      ? "Upgrade ObsidianRBX"
                      : "Install ObsidianRBX"}
                  </h1>
                  <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                    Next-generation encrypted Roblox account vault, multi-instance Win32 launcher,
                    window grid tiler, server browser, and FastFlags suite—packaged into a crisp{" "}
                    <span className="text-zinc-200 font-medium">{rawMb} MB</span> native runtime.
                  </p>
                </div>

                {/* Live System Pre-Flight Checks */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="glass-box rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-300">
                      <Cpu className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">WebView2 Engine</div>
                      <div className="text-xs font-semibold text-white truncate">
                        {preflight?.webview2Version
                          ? `Ready (v${preflight.webview2Version.split(".")[0]})`
                          : "Checking..."}
                      </div>
                    </div>
                  </div>

                  <div className="glass-box rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-violet-500/15 text-violet-300">
                      <Gamepad2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">Roblox Player</div>
                      <div className="text-xs font-semibold text-white truncate">
                        {preflight?.robloxDetected ? "Detected on PC" : "Ready (Auto-links)"}
                      </div>
                    </div>
                  </div>

                  <div className="glass-box rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-sky-500/15 text-sky-300">
                      <HardDrive className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">Available Space</div>
                      <div className="text-xs font-semibold text-white font-mono">
                        {freeGb} GB free
                      </div>
                    </div>
                  </div>

                  <div className="glass-box rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-amber-500/15 text-amber-300">
                      <Download className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">Legacy RAM Vault</div>
                      <div className="text-xs font-semibold text-white truncate">
                        {preflight?.legacyRamDetected
                          ? "Detected (1-Click Import)"
                          : "Fresh Install"}
                      </div>
                    </div>
                  </div>
                </div>

                {preflight?.existingInstallDir && (
                  <div className="rounded-2xl px-4 py-3 bg-violet-500/10 border border-violet-400/25 text-xs text-violet-200">
                    Existing installation detected at{" "}
                    <code className="text-white">{preflight.existingInstallDir}</code>. Upgrading
                    preserves your encrypted vault and settings automatically.
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
                {preflight?.existingInstallDir ? (
                  <button
                    onClick={() => setStage("uninstall")}
                    className="rounded-xl px-4 py-2.5 text-xs font-medium bg-rose-500/12 hover:bg-rose-500/22 text-rose-300 border border-rose-500/25 flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Uninstall Existing
                  </button>
                ) : (
                  <span className="text-[11px] text-zinc-500">
                    No admin/UAC elevation required • Clean per-user install
                  </span>
                )}

                <button
                  onClick={() => setStage("configure")}
                  className="btn-crystal rounded-xl px-6 py-2.5 text-xs font-semibold flex items-center gap-2"
                >
                  {preflight?.existingInstallDir ? "Configure Upgrade" : "Continue Setup"}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}

          {/* STAGE 2: CONFIGURE OPTIONS */}
          {stage === "configure" && (
            <>
              <div className="space-y-5">
                <div>
                  <h2 className="text-2xl font-bold tracking-tight text-white">
                    Customize Installation
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    Choose destination folder and Windows Shell integrations.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                    Install Location
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={installDir}
                      onChange={(e) => setInstallDir(e.target.value)}
                      className="flex-1 rounded-xl px-3.5 py-2.5 text-xs font-mono bg-black/50 border border-white/10 text-white focus:outline-none focus:border-violet-400/70"
                    />
                    <button
                      onClick={handleBrowse}
                      className="btn-ghost rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-violet-300" />
                      Browse
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    {
                      checked: desktopShortcut,
                      toggle: () => setDesktopShortcut(!desktopShortcut),
                      title: "Desktop Shortcut",
                      desc: "Native .lnk with Obsidian icon",
                      icon: Monitor,
                    },
                    {
                      checked: startMenuShortcut,
                      toggle: () => setStartMenuShortcut(!startMenuShortcut),
                      title: "Start Menu Entry",
                      desc: "Searchable in Windows Start",
                      icon: LayoutGrid,
                    },
                    {
                      checked: registerUninstall,
                      toggle: () => setRegisterUninstall(!registerUninstall),
                      title: "Windows Installed Apps",
                      desc: "Adds clean Uninstaller entry",
                      icon: Settings2,
                    },
                    {
                      checked: startWithWindows,
                      toggle: () => setStartWithWindows(!startWithWindows),
                      title: "Start With Windows",
                      desc: "Auto-launch on user sign-in",
                      icon: Power,
                    },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.title}
                        type="button"
                        onClick={opt.toggle}
                        className={`text-left p-3.5 rounded-2xl border transition-all flex items-start gap-3 ${
                          opt.checked
                            ? "bg-violet-500/15 border-violet-400/50 shadow-md shadow-violet-950/30"
                            : "bg-white/[0.02] border-white/[0.07] hover:border-white/15"
                        }`}
                      >
                        <div
                          className={`p-2 rounded-xl ${
                            opt.checked
                              ? "bg-violet-500/25 text-violet-200"
                              : "bg-white/[0.05] text-zinc-500"
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-white flex items-center justify-between">
                            {opt.title}
                            <span
                              className={`w-2 h-2 rounded-full ${
                                opt.checked
                                  ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                                  : "bg-zinc-700"
                              }`}
                            />
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-0.5">{opt.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
                <button
                  onClick={() => setStage("welcome")}
                  className="btn-ghost rounded-xl px-4 py-2.5 text-xs font-medium flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
                <button
                  onClick={handleRunInstall}
                  className="btn-crystal rounded-xl px-6 py-2.5 text-xs font-semibold flex items-center gap-2"
                >
                  <ObsidianLogoSvg className="w-4 h-4" />
                  Install ObsidianRBX
                </button>
              </div>
            </>
          )}

          {/* STAGE 3: LIVE ANIMATED DEPLOYMENT */}
          {stage === "installing" && (
            <div className="flex-1 flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-violet-300">
                    {error ? "Operation Halted" : "Deploying Native Runtime"}
                  </div>
                  <h2 className="text-xl font-bold text-white mt-0.5">{stepTitle}</h2>
                  <p className="text-xs text-zinc-400 mt-0.5 truncate max-w-[380px]">
                    {stepDetail}
                  </p>
                </div>

                {/* Energy Progress Ring */}
                <div className="relative w-16 h-16 shrink-0">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
                    <circle
                      cx="32"
                      cy="32"
                      r="27"
                      stroke="rgba(255,255,255,0.08)"
                      strokeWidth="5"
                      fill="none"
                    />
                    <circle
                      cx="32"
                      cy="32"
                      r="27"
                      stroke="url(#orbGrad)"
                      strokeWidth="5"
                      strokeLinecap="round"
                      fill="none"
                      strokeDasharray={169.6}
                      strokeDashoffset={169.6 - (169.6 * progress) / 100}
                      style={{ transition: "stroke-dashoffset 220ms ease" }}
                    />
                    <defs>
                      <linearGradient id="orbGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#8b5cf6" />
                        <stop offset="100%" stopColor="#38bdf8" />
                      </linearGradient>
                    </defs>
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-xs font-mono font-bold text-white">
                    {progress}%
                  </span>
                </div>
              </div>

              {/* Laser Progress Bar */}
              <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 via-indigo-400 to-sky-400 transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>

              {/* Live Deployment Log */}
              <div className="flex-1 rounded-2xl bg-black/55 border border-white/[0.07] p-3.5 font-mono text-[11px] text-zinc-300 overflow-y-auto log-scroll space-y-1.5">
                {logs.map((line, i) => (
                  <div
                    key={i}
                    className={
                      line.startsWith("[DONE]")
                        ? "text-emerald-300"
                        : line.startsWith("[CRYPTO]")
                        ? "text-violet-300"
                        : "text-zinc-300"
                    }
                  >
                    {line}
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>

              {error && (
                <div className="space-y-3">
                  <div className="rounded-xl p-3 bg-rose-500/12 border border-rose-500/30 text-xs text-rose-200">
                    {error}
                  </div>
                  <div className="flex justify-end">
                    <button
                      onClick={() => setStage("configure")}
                      className="btn-ghost rounded-xl px-4 py-2 text-xs"
                    >
                      Back to Options
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STAGE 4: COMPLETE */}
          {stage === "done" && summary && (
            <>
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center text-emerald-300">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-white">ObsidianRBX Installed!</h2>
                    <p className="text-xs text-emerald-300/90 mt-0.5">
                      SHA-256 integrity verified • Ready to launch
                    </p>
                  </div>
                </div>

                <div className="glass-box rounded-2xl p-4 space-y-2.5 text-xs">
                  <div className="flex justify-between gap-4">
                    <span className="text-zinc-400">Install Folder</span>
                    <span className="font-mono text-zinc-100 truncate">{summary.installDir}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-zinc-400">Executable Size</span>
                    <span className="font-mono text-zinc-100">
                      {(summary.installedBytes / 1_048_576).toFixed(2)} MB
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-zinc-400">Shortcuts</span>
                    <span className="text-zinc-200 text-right">
                      {summary.shortcutsCreated.length > 0
                        ? `${summary.shortcutsCreated.length} created`
                        : "None selected"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-zinc-400">Windows Apps Entry</span>
                    <span className="text-emerald-300">
                      {summary.registeredInWindows ? "Registered" : "Skipped"}
                    </span>
                  </div>
                </div>

                {preflight?.legacyRamDetected && (
                  <div className="rounded-2xl p-3.5 bg-violet-500/10 border border-violet-400/25 text-xs text-violet-200">
                    Tip: Once ObsidianRBX opens, click <strong>One-Click Import RAM Vault</strong>{" "}
                    on the Dashboard to migrate all your existing accounts instantly.
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
                <button
                  onClick={() => appWindow.close()}
                  className="btn-ghost rounded-xl px-4 py-2.5 text-xs font-medium"
                >
                  Close Setup
                </button>
                <button
                  onClick={() =>
                    invoke("launch_and_exit", { exePath: summary.exePath }).catch((e) =>
                      setError(String(e))
                    )
                  }
                  className="btn-crystal rounded-xl px-6 py-2.5 text-xs font-semibold flex items-center gap-2"
                >
                  <Rocket className="w-4 h-4" />
                  Launch ObsidianRBX Now
                </button>
              </div>
            </>
          )}

          {/* UNINSTALL CONFIRMATION */}
          {stage === "uninstall" && (
            <>
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-white">Uninstall ObsidianRBX</h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Removes application files, shortcuts, and Windows registry entries.
                    </p>
                  </div>
                </div>

                <label className="glass-box rounded-2xl p-4 flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wipeVault}
                    onChange={(e) => setWipeVault(e.target.checked)}
                    className="mt-0.5 accent-rose-500"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      Also permanently delete my encrypted account vault & settings
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-1">
                      Leave unchecked to safely keep your encrypted <code>vault.orb</code> in{" "}
                      <code>%AppData%\ObsidianRBX</code> for future reinstalls.
                    </div>
                  </div>
                </label>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
                <button
                  onClick={() =>
                    preflight?.uninstallMode ? appWindow.close() : setStage("welcome")
                  }
                  className="btn-ghost rounded-xl px-4 py-2.5 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  onClick={handleRunUninstall}
                  className="rounded-xl px-6 py-2.5 text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-950/60 flex items-center gap-2"
                >
                  <Trash2 className="w-4 h-4" />
                  Confirm Uninstall
                </button>
              </div>
            </>
          )}

          {/* UNINSTALLED COMPLETE */}
          {stage === "uninstalled" && uninstallSummary && (
            <>
              <div className="space-y-4">
                <h2 className="text-2xl font-bold text-white">ObsidianRBX Removed</h2>
                <p className="text-xs text-zinc-400">
                  {uninstallSummary.vaultWiped
                    ? "Application and encrypted vault data have been removed."
                    : "Application removed. Your encrypted vault in %AppData%\\ObsidianRBX was safely preserved."}
                </p>
                <div className="glass-box rounded-2xl p-4 space-y-1.5 text-xs text-zinc-300">
                  {uninstallSummary.itemsRemoved.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex justify-end pt-4 border-t border-white/[0.07]">
                <button
                  onClick={() => appWindow.close()}
                  className="btn-ghost rounded-xl px-5 py-2.5 text-xs font-medium"
                >
                  Finish & Close
                </button>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
