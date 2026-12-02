import React, { useEffect, useState } from "react";
import { Gauge, Save, RotateCcw, FolderCheck, AlertTriangle, Sparkles } from "lucide-react";
import { api } from "../api";
import type { FastFlagsState } from "../types";

interface Props {
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

const PRESETS: { name: string; desc: string; fps: number; flags: Record<string, unknown> }[] = [
  {
    name: "Clean 240 FPS",
    desc: "Unlocks framerate to 240 FPS with minimal flags.",
    fps: 240,
    flags: {},
  },
  {
    name: "Competitive 360 FPS",
    desc: "High refresh target + reduced texture streaming overhead.",
    fps: 360,
    flags: {
      DFFlagDisableDPIScale: true,
      FFlagDebugGraphicsPreferD3D11: true,
    },
  },
  {
    name: "Multi-Instance Low Power (30 FPS)",
    desc: "Caps framerate to 30 FPS to run many accounts smoothly on low GPU.",
    fps: 30,
    flags: {
      DFIntTextureQualityOverride: 1,
      DFFlagTextureQualityOverrideEnabled: true,
    },
  },
];

export const FastFlagsView: React.FC<Props> = ({ onToast }) => {
  const [state, setState] = useState<FastFlagsState | null>(null);
  const [unlockFps, setUnlockFps] = useState(false);
  const [maxFps, setMaxFps] = useState(240);
  const [customJson, setCustomJson] = useState("{}");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const s = await api.getFastFlagsState();
      setState(s);
      setUnlockFps(s.unlockFps);
      setMaxFps(s.maxFps);
      setCustomJson(s.customFlagsJson || "{}");
    } catch (err) {
      onToast("error", "Failed to read FastFlags", String(err));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async (applyNow: boolean) => {
    setBusy(true);
    try {
      const next = await api.saveAndApplyFastFlags({
        unlockFps,
        maxFps,
        customFlagsJson: customJson,
        applyNow,
      });
      setState(next);
      onToast(
        "success",
        applyNow ? "FastFlags Applied to Roblox" : "FastFlags Saved",
        applyNow
          ? "Updated ClientSettings\\ClientAppSettings.json"
          : "Will apply automatically on next launch."
      );
    } catch (err) {
      onToast("error", "FastFlags Error", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      const next = await api.resetFastFlags();
      setState(next);
      onToast("info", "ClientAppSettings.json Removed", "Restored stock Roblox client flags.");
    } catch (err) {
      onToast("error", "Reset Failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            FastFlags & FPS Manager
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Automatically patches <code className="text-zinc-300">ClientSettings\ClientAppSettings.json</code> globally or with per-account FPS overrides.
          </p>
        </div>
        <button
          onClick={handleReset}
          disabled={busy}
          className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
          Restore Stock Roblox Flags
        </button>
      </div>

      {/* Detected Roblox Version Banner */}
      <div className="glass-panel rounded-2xl p-4 flex items-center gap-3">
        {state?.robloxVersionDir ? (
          <>
            <FolderCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">Active Roblox Version Detected</div>
              <div className="text-xs text-zinc-400 font-mono truncate">
                {state.settingsFilePath}
              </div>
            </div>
          </>
        ) : (
          <>
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <div className="text-xs font-semibold text-amber-200">
                Roblox Installation Not Detected Yet
              </div>
              <div className="text-xs text-zinc-400">
                Launch Roblox Player once so ObsidianRBX can detect your active{" "}
                <code>version-*</code> folder.
              </div>
            </div>
          </>
        )}
      </div>

      {/* Quick Presets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            onClick={() => {
              setUnlockFps(true);
              setMaxFps(p.fps);
              setCustomJson(JSON.stringify(p.flags, null, 2));
            }}
            className="glass-card rounded-2xl p-4 text-left space-y-1.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-violet-300" />
                {p.name}
              </span>
              <span className="text-[11px] font-mono text-violet-300">{p.fps} FPS</span>
            </div>
            <p className="text-[11.5px] text-zinc-400 leading-relaxed">{p.desc}</p>
          </button>
        ))}
      </div>

      {/* Editor Panel */}
      <div className="glass-panel rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={unlockFps}
              onChange={(e) => setUnlockFps(e.target.checked)}
              className="w-4 h-4 accent-violet-500"
            />
            <div>
              <div className="text-sm font-medium text-white">Enable Global FPS Cap Override</div>
              <div className="text-xs text-zinc-400">
                Writes <code>DFIntTaskSchedulerTargetFps</code> (can be overridden per account in Inspector).
              </div>
            </div>
          </label>

          <div className="flex items-center gap-3">
            <Gauge className="w-4 h-4 text-violet-300" />
            <input
              type="range"
              min={15}
              max={600}
              step={5}
              value={Math.min(600, maxFps)}
              onChange={(e) => setMaxFps(Number(e.target.value))}
              className="w-40 accent-violet-500"
            />
            <input
              type="number"
              min={15}
              max={2400}
              value={maxFps}
              onChange={(e) => setMaxFps(Number(e.target.value))}
              className="obsidian-input w-20 rounded-xl px-2.5 py-1.5 text-xs font-mono text-center"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            Custom FastFlags JSON (<code>ClientAppSettings.json</code>)
          </label>
          <textarea
            rows={9}
            value={customJson}
            onChange={(e) => setCustomJson(e.target.value)}
            spellCheck={false}
            className="obsidian-input w-full rounded-2xl p-3.5 text-xs font-mono leading-relaxed"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => handleSave(true)}
            disabled={busy}
            className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold flex items-center gap-2"
          >
            <Save className="w-3.5 h-3.5" />
            Save & Apply to Roblox Now
          </button>
          <button
            onClick={() => handleSave(false)}
            disabled={busy}
            className="btn-secondary rounded-xl px-4 py-2.5 text-xs font-medium"
          >
            Save Only (Apply on Next Launch)
          </button>
        </div>
      </div>
    </div>
  );
};
