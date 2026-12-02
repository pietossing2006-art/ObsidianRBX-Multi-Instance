import React, { useEffect, useState } from "react";
import { Webhook, KeyRound, Copy, ShieldCheck, ShieldAlert, Save, RefreshCw } from "lucide-react";
import { api } from "../api";
import type { LocalApiConfig, LocalApiStatus } from "../types";

interface Props {
  onStatusChanged: (status: LocalApiStatus) => void;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const LocalApiView: React.FC<Props> = ({ onStatusChanged, onToast }) => {
  const [status, setStatus] = useState<LocalApiStatus | null>(null);
  const [cfg, setCfg] = useState<LocalApiConfig>({
    enabled: false,
    port: 7963,
    tokenSha256: null,
    tokenPrefix: null,
    allowGetAccounts: true,
    allowLaunchAccount: true,
    allowAccountEditing: false,
    allowGetCookie: false,
  });
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const s = await api.getLocalApiStatus();
    setStatus(s);
    setCfg(s.config);
    onStatusChanged(s);
  };

  useEffect(() => {
    load();
  }, []);

  const handleGenerateToken = async () => {
    setBusy(true);
    try {
      const raw = await api.regenerateLocalApiToken();
      setFreshToken(raw);
      await load();
      onToast(
        "success",
        "New Bearer Token Generated",
        "Copy it now — ObsidianRBX stores only its SHA-256 hash."
      );
    } catch (err) {
      onToast("error", "Token generation failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      const next = await api.configureLocalApi(cfg);
      setStatus(next);
      setCfg(next.config);
      onStatusChanged(next);
      onToast(
        "success",
        next.running ? `REST API Listening on ${next.bindAddress}` : "Local REST API Stopped"
      );
    } catch (err) {
      onToast("error", "API Configuration Failed", String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Hardened Local REST API
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Strictly bound to <code className="text-zinc-300">127.0.0.1</code> only, authenticated via SHA-256 hashed{" "}
            <code className="text-zinc-300">Authorization: Bearer</code> tokens (never query strings).
          </p>
        </div>
        <div
          className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-2 ${
            status?.running
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/25"
              : "bg-white/[0.04] text-zinc-400 border-white/[0.08]"
          }`}
        >
          <Webhook className="w-3.5 h-3.5" />
          {status?.running ? `Online — ${status.bindAddress}` : "Stopped"}
        </div>
      </div>

      {/* Bearer Token Management */}
      <div className="glass-panel rounded-2xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-violet-300" />
            <div>
              <div className="text-sm font-semibold text-white">API Bearer Token</div>
              <div className="text-xs text-zinc-400">
                {cfg.tokenPrefix
                  ? `Active token prefix: ${cfg.tokenPrefix} (SHA-256 hashed at rest)`
                  : "No Bearer token generated yet — generate one before enabling the API."}
              </div>
            </div>
          </div>
          <button
            onClick={handleGenerateToken}
            disabled={busy}
            className="btn-secondary rounded-xl px-3.5 py-2 text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5 text-violet-300" />
            {cfg.tokenPrefix ? "Rotate Token" : "Generate Token"}
          </button>
        </div>

        {freshToken && (
          <div className="rounded-xl p-3.5 bg-violet-500/12 border border-violet-400/30 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-violet-200">
                One-time Bearer Token (save this now):
              </div>
              <div className="font-mono text-xs text-white truncate mt-0.5">{freshToken}</div>
            </div>
            <button
              onClick={() => {
                navigator.clipboard.writeText(freshToken);
                onToast("info", "API Token Copied");
              }}
              className="btn-primary rounded-lg px-3 py-1.5 text-xs flex items-center gap-1.5 shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy
            </button>
          </div>
        )}
      </div>

      {/* Server & Granular Permissions */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-3 p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
              className="w-4 h-4 accent-violet-500"
            />
            <div>
              <div className="text-xs font-semibold text-white">Enable Localhost REST API</div>
              <div className="text-[11px] text-zinc-400">Listens strictly on 127.0.0.1</div>
            </div>
          </label>

          <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.06] flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-white">Local Port</div>
              <div className="text-[11px] text-zinc-400">Default: 7963</div>
            </div>
            <input
              type="number"
              min={1024}
              max={65535}
              value={cfg.port}
              onChange={(e) => setCfg({ ...cfg, port: Number(e.target.value) })}
              className="obsidian-input w-24 rounded-xl px-3 py-1.5 text-xs font-mono text-center"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.02] border border-white/[0.05] cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.allowGetAccounts}
              onChange={(e) => setCfg({ ...cfg, allowGetAccounts: e.target.checked })}
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-medium text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Allow List Accounts
              </div>
              <div className="text-[11px] text-zinc-500">GET /api/v1/accounts (cookies excluded)</div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.02] border border-white/[0.05] cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.allowLaunchAccount}
              onChange={(e) => setCfg({ ...cfg, allowLaunchAccount: e.target.checked })}
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-medium text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Allow Launch Account
              </div>
              <div className="text-[11px] text-zinc-500">POST /api/v1/accounts/:id/launch</div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.02] border border-white/[0.05] cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.allowAccountEditing}
              onChange={(e) => setCfg({ ...cfg, allowAccountEditing: e.target.checked })}
              className="mt-0.5 accent-violet-500"
            />
            <div>
              <div className="text-xs font-medium text-white">Allow Metadata Editing</div>
              <div className="text-[11px] text-zinc-500">PATCH /api/v1/accounts/:id</div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/[0.05] border border-amber-400/20 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.allowGetCookie}
              onChange={(e) => setCfg({ ...cfg, allowGetCookie: e.target.checked })}
              className="mt-0.5 accent-amber-500"
            />
            <div>
              <div className="text-xs font-medium text-amber-200 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                Allow Cookie Retrieval (Sensitive)
              </div>
              <div className="text-[11px] text-zinc-400">
                Disabled by default. Enable only for trusted local scripts.
              </div>
            </div>
          </label>
        </div>

        <button
          onClick={handleSave}
          disabled={busy}
          className="btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold flex items-center gap-2"
        >
          <Save className="w-3.5 h-3.5" />
          Apply API Settings
        </button>
      </div>

      {/* Quick Reference */}
      <div className="glass-panel rounded-2xl p-5 space-y-2.5">
        <div className="text-xs font-semibold text-white">Endpoint Examples</div>
        <pre className="rounded-xl bg-black/45 border border-white/[0.06] p-3.5 text-[11px] font-mono text-zinc-300 overflow-x-auto leading-relaxed">
{`# Health Check (no auth)
curl http://127.0.0.1:${cfg.port}/api/v1/health

# List Vault Accounts
curl -H "Authorization: Bearer <TOKEN>" http://127.0.0.1:${cfg.port}/api/v1/accounts

# Launch an Account into a Place (properly awaited async response)
curl -X POST -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \\
  -d '{"placeId": 2753915549}' http://127.0.0.1:${cfg.port}/api/v1/accounts/<ACCOUNT_ID_OR_USERNAME>/launch`}
        </pre>
      </div>
    </div>
  );
};
