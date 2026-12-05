import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Clock,
  Copy,
  Crosshair,
  Filter,
  Gauge,
  Globe,
  Hash,
  Layers,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  MapPin,
  Play,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Star,
  Terminal,
  Trash2,
  Users,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  AccountView,
  FavoriteGame,
  GameSearchItem,
  RecentGame,
  ServerEntry,
  ServerRegionResult,
} from "../types";
import { CheckSvg, RobloxTileSvg } from "./ObsidianIcons";

const MAX_SERVER_POOL = 200;
const SCAN_CONCURRENCY = 4;
const REGION_CACHE_TTL_MS = 120_000;

const EU_COUNTRY_CODES = new Set([
  "DE",
  "NL",
  "GB",
  "FR",
  "PL",
  "SE",
  "IE",
  "FI",
  "ES",
  "IT",
  "CH",
  "AT",
  "BE",
  "CZ",
  "NO",
  "DK",
  "PT",
  "RO",
  "HU",
  "BG",
]);

type SortMode =
  | "quality"
  | "ping"
  | "fps"
  | "players-asc"
  | "players-desc"
  | "open-slots";

type ViewMode = "table" | "cards";

interface Props {
  placeId: string;
  onChangePlaceId: (v: string) => void;
  favorites: FavoriteGame[];
  recents: RecentGame[];
  accounts: AccountView[];
  selectedIds: string[];
  onFavoritesChanged: (favs: FavoriteGame[]) => void;
  selectedAccountCount: number;
  onJoinServer: (
    placeId: number,
    jobId?: string,
    vipAccess?: string
  ) => Promise<void>;
  onToast: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string
  ) => void;
}

interface ParsedGameInput {
  placeId: number | null;
  jobId: string | null;
  source: "numeric" | "url" | "uri" | "keyword";
}

interface EnrichedServer {
  srv: ServerEntry;
  effectivePing: number | null;
  isMeasuredPing: boolean;
  freeSlots: number;
  fillPct: number;
  isFull: boolean;
  qualityScore: number;
  countryCode: string | null;
  regionValid: boolean;
  regionUnavailable: boolean;
}

interface RegionPill {
  code: string;
  label: string;
  count: number;
}

interface ScanProgress {
  active: boolean;
  done: number;
  total: number;
  resolved: number;
  failed: number;
}

interface CachedRegion {
  ts: number;
  data: ServerRegionResult;
}

function parseGameInput(raw: string): ParsedGameInput {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { placeId: null, jobId: null, source: "keyword" };
  }

  const pureNum = trimmed.replace(/^#/, "");
  if (/^\d{4,18}$/.test(pureNum)) {
    const num = Number(pureNum);
    if (Number.isSafeInteger(num) && num > 0) {
      return { placeId: num, jobId: null, source: "numeric" };
    }
  }

  const rbxPlace = trimmed.match(/[?&]?placeId=(\d{4,18})/i);
  const rbxJob = trimmed.match(
    /[?&]?(?:gameInstanceId|gameId)=([0-9a-fA-F-]{8,64})/i
  );
  if (rbxPlace) {
    const num = Number(rbxPlace[1]);
    if (Number.isSafeInteger(num) && num > 0) {
      return {
        placeId: num,
        jobId: rbxJob ? rbxJob[1] : null,
        source: "uri",
      };
    }
  }

  const gamesUrlMatch = trimmed.match(
    /roblox\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/(\d{4,18})/i
  );
  if (gamesUrlMatch) {
    const num = Number(gamesUrlMatch[1]);
    if (Number.isSafeInteger(num) && num > 0) {
      return {
        placeId: num,
        jobId: rbxJob ? rbxJob[1] : null,
        source: "url",
      };
    }
  }

  const shortPathMatch = trimmed.match(/(?:^|\/)games\/(\d{4,18})(?:\/|\?|$)/i);
  if (shortPathMatch) {
    const num = Number(shortPathMatch[1]);
    if (Number.isSafeInteger(num) && num > 0) {
      return {
        placeId: num,
        jobId: rbxJob ? rbxJob[1] : null,
        source: "url",
      };
    }
  }

  return { placeId: null, jobId: null, source: "keyword" };
}

function parseDirectJobInput(raw: string): {
  placeId: number | null;
  jobId: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { placeId: null, jobId: "" };

  const placeMatch =
    trimmed.match(/[?&]?placeId=(\d{4,18})/i) ??
    trimmed.match(/\/games\/(\d{4,18})/i);
  const jobMatch = trimmed.match(
    /[?&]?(?:gameInstanceId|gameId)=([0-9a-fA-F-]{8,64})/i
  );

  if (jobMatch) {
    const parsedPlace = placeMatch ? Number(placeMatch[1]) : null;
    return {
      placeId:
        parsedPlace && Number.isSafeInteger(parsedPlace) && parsedPlace > 0
          ? parsedPlace
          : null,
      jobId: jobMatch[1].trim(),
    };
  }

  return { placeId: null, jobId: trimmed };
}

function getEffectivePing(srv: ServerEntry): number | null {
  if (srv.measuredPingMs != null && Number.isFinite(srv.measuredPingMs)) {
    return srv.measuredPingMs;
  }
  if (srv.ping != null && Number.isFinite(srv.ping)) {
    return srv.ping;
  }
  return null;
}

function isRegionUnavailable(region: string | null): boolean {
  if (!region) return false;
  return (
    region === "Lookup Failed" ||
    region === "Unknown Region" ||
    region.startsWith("Unavailable")
  );
}

function isRegionValid(region: string | null): boolean {
  return Boolean(region && region.trim() && !isRegionUnavailable(region));
}

function extractCountryCode(region: string | null): string | null {
  if (!isRegionValid(region) || !region) return null;
  const trimmed = region.trim();
  const commaIdx = trimmed.lastIndexOf(",");
  if (commaIdx !== -1) {
    const code = trimmed.slice(commaIdx + 1).trim().toUpperCase();
    if (/^[A-Z]{2,3}$/.test(code)) return code;
  }
  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2,3}$/.test(upper)) return upper;
  return upper;
}

function computeQualityScore(srv: ServerEntry, requiredSlots: number): number {
  const freeSlots = Math.max(0, srv.maxPlayers - srv.playing);
  const isFull = srv.maxPlayers > 0 && freeSlots === 0;

  const ping = getEffectivePing(srv);
  let pingScore = 18;
  if (ping != null) {
    if (ping <= 35) pingScore = 40;
    else if (ping <= 80) pingScore = 40 - ((ping - 35) / 45) * 8;
    else if (ping <= 150) pingScore = 32 - ((ping - 80) / 70) * 14;
    else if (ping <= 280) pingScore = 18 - ((ping - 150) / 130) * 16;
    else pingScore = 0;
    if (srv.measuredPingMs != null) {
      pingScore = Math.min(40, pingScore + 2);
    }
  }

  let fpsScore = 18;
  if (srv.fps != null && Number.isFinite(srv.fps)) {
    if (srv.fps >= 59) fpsScore = 35;
    else if (srv.fps >= 55) fpsScore = 29 + ((srv.fps - 55) / 4) * 6;
    else if (srv.fps >= 45) fpsScore = 16 + ((srv.fps - 45) / 10) * 13;
    else if (srv.fps >= 25) fpsScore = ((srv.fps - 25) / 20) * 16;
    else fpsScore = 0;
  }

  let slotScore = 0;
  if (!isFull) {
    if (srv.maxPlayers <= 0) {
      slotScore = 15;
    } else if (freeSlots >= requiredSlots) {
      const occupancy = srv.playing / srv.maxPlayers;
      slotScore = occupancy <= 0.85 ? 25 : 20;
    } else {
      slotScore = 12;
    }
  }

  const raw = Math.round(pingScore + fpsScore + slotScore);
  return isFull ? Math.min(28, raw) : Math.max(0, Math.min(100, raw));
}

function truncateJobId(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}...${id.slice(-6)}`;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function pingBadgeClass(ping: number | null): string {
  if (ping == null) {
    return "bg-white/[0.05] text-zinc-400 border-white/[0.08]";
  }
  if (ping < 60) {
    return "bg-emerald-500/15 text-emerald-300 border-emerald-400/30";
  }
  if (ping < 120) {
    return "bg-sky-500/15 text-sky-300 border-sky-400/30";
  }
  if (ping < 200) {
    return "bg-amber-500/15 text-amber-300 border-amber-400/30";
  }
  return "bg-rose-500/15 text-rose-300 border-rose-400/30";
}

function pingTextClass(ping: number | null): string {
  if (ping == null) return "text-zinc-400";
  if (ping < 60) return "text-emerald-300";
  if (ping < 120) return "text-sky-300";
  if (ping < 200) return "text-amber-300";
  return "text-rose-300";
}

function fpsTone(fps: number | null): { text: string; bar: string; pct: number } {
  if (fps == null || !Number.isFinite(fps)) {
    return { text: "text-zinc-500", bar: "bg-zinc-600", pct: 0 };
  }
  const pct = Math.max(4, Math.min(100, Math.round((fps / 60) * 100)));
  if (fps >= 58) {
    return { text: "text-emerald-300", bar: "bg-emerald-400", pct };
  }
  if (fps >= 45) {
    return { text: "text-amber-300", bar: "bg-amber-400", pct };
  }
  return { text: "text-rose-300", bar: "bg-rose-400", pct };
}

function capacityTone(
  isFull: boolean,
  fillPct: number,
  freeSlots: number,
  requiredSlots: number
): { bar: string; badge: string } {
  if (isFull) {
    return {
      bar: "bg-rose-500",
      badge: "bg-rose-500/15 text-rose-300 border-rose-400/30",
    };
  }
  if (fillPct >= 80 || freeSlots < requiredSlots) {
    return {
      bar: "bg-amber-400",
      badge: "bg-amber-500/15 text-amber-300 border-amber-400/30",
    };
  }
  return {
    bar: "bg-emerald-400",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
  };
}

function scoreTone(score: number, isFull: boolean): string {
  if (isFull) return "bg-rose-500/15 text-rose-300 border-rose-400/30";
  if (score >= 82) return "bg-emerald-500/15 text-emerald-300 border-emerald-400/30";
  if (score >= 64) return "bg-sky-500/15 text-sky-300 border-sky-400/30";
  if (score >= 45) return "bg-amber-500/15 text-amber-300 border-amber-400/30";
  return "bg-rose-500/15 text-rose-300 border-rose-400/30";
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

interface SearchResultCardProps {
  game: GameSearchItem;
  isActive: boolean;
  isFavorited: boolean;
  onSelect: (game: GameSearchItem) => void;
  onToggleFavorite: (placeId: number) => void;
}

const SearchResultCard = React.memo<SearchResultCardProps>(
  ({ game, isActive, isFavorited, onSelect, onToggleFavorite }) => {
    return (
      <div
        className={`rounded-xl p-2.5 flex items-center gap-2.5 transition-colors ${
          isActive ? "glass-card-selected" : "glass-card"
        }`}
      >
        <button
          type="button"
          onClick={() => onSelect(game)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
        >
          {game.iconUrl ? (
            <img
              src={game.iconUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-11 h-11 rounded-xl object-cover shrink-0 ring-1 ring-white/10"
            />
          ) : (
            <div className="w-11 h-11 rounded-xl bg-accent-soft border border-accent flex items-center justify-center text-accent shrink-0">
              <RobloxTileSvg className="w-5 h-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-white truncate">
              {game.name}
            </div>
            <div className="text-[11px] text-zinc-400 truncate mt-0.5">
              {game.creatorName ? `by ${game.creatorName}` : `Place #${game.placeId}`}
            </div>
            <div className="flex items-center gap-2 mt-1">
              {game.playerCount != null && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  {formatCompactCount(game.playerCount)} active
                </span>
              )}
              <span className="font-mono text-[10.5px] text-zinc-500">
                #{game.placeId}
              </span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onToggleFavorite(game.placeId)}
          title={isFavorited ? "Remove from Favorites" : "Pin to Favorites"}
          className={`p-1.5 rounded-lg border transition-colors shrink-0 cursor-pointer ${
            isFavorited
              ? "bg-amber-500/15 border-amber-400/35 text-amber-300"
              : "bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-amber-300 hover:border-amber-400/30"
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${isFavorited ? "fill-amber-400" : ""}`} />
        </button>
      </div>
    );
  }
);

interface ServerRowItemProps {
  item: EnrichedServer;
  rankIndex: number;
  isTopBest: boolean;
  requiredSlots: number;
  probing: boolean;
  joining: boolean;
  copiedKey: string | null;
  onProbe: (srv: ServerEntry) => void;
  onJoin: (srv: ServerEntry) => void;
  onCopyJobId: (srv: ServerEntry) => void;
  onCopyJoinCmd: (srv: ServerEntry) => void;
}

const ServerTableRow = React.memo<ServerRowItemProps>(
  ({
    item,
    rankIndex,
    isTopBest,
    requiredSlots,
    probing,
    joining,
    copiedKey,
    onProbe,
    onJoin,
    onCopyJobId,
    onCopyJoinCmd,
  }) => {
    const {
      srv,
      effectivePing,
      isMeasuredPing,
      freeSlots,
      fillPct,
      isFull,
      qualityScore,
      regionValid,
      regionUnavailable,
    } = item;
    const cap = capacityTone(isFull, fillPct, freeSlots, requiredSlots);
    const fps = fpsTone(srv.fps);
    const jobCopied = copiedKey === `job:${srv.id}`;
    const cmdCopied = copiedKey === `cmd:${srv.id}`;

    return (
      <tr
        className={`transition-colors hover:bg-white/[0.03] ${
          isTopBest ? "bg-accent-soft/40" : ""
        }`}
      >
        {/* Quality Score & Rank */}
        <td className="py-2.5 pl-4 pr-2 whitespace-nowrap">
          <div className="flex items-center gap-1.5">
            {isTopBest ? (
              <span className="accent-badge inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-semibold">
                <Sparkles className="w-3 h-3" />
                #1 Best
              </span>
            ) : (
              <span className="font-mono text-[11px] text-zinc-500 w-6 text-right">
                #{rankIndex + 1}
              </span>
            )}
            <span
              className={`font-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md border ${scoreTone(
                qualityScore,
                isFull
              )}`}
              title="Composite Quality Score (0-100): open slots, ping, and server FPS"
            >
              {qualityScore}
            </span>
          </div>
        </td>

        {/* Server / Job ID */}
        <td className="py-2.5 px-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="min-w-0">
              {srv.isVip ? (
                <div className="flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className="text-xs font-medium text-white truncate max-w-[170px]">
                    {srv.vipName || "VIP Server"}
                  </span>
                </div>
              ) : (
                <div
                  className="font-mono text-[11.5px] text-zinc-200"
                  title={srv.id}
                >
                  {truncateJobId(srv.id)}
                </div>
              )}
              {srv.isVip && (
                <div className="font-mono text-[10px] text-zinc-500" title={srv.id}>
                  ID {truncateJobId(srv.id)}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onCopyJobId(srv)}
                title={srv.isVip ? "Copy VIP Server ID" : "Copy full Job ID"}
                className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                {jobCopied ? (
                  <CheckSvg className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onCopyJoinCmd(srv)}
                title="Copy roblox:// join command"
                className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                {cmdCopied ? (
                  <CheckSvg className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Terminal className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </td>

        {/* Capacity Bar & Open Slots */}
        <td className="py-2.5 px-2.5 whitespace-nowrap">
          <div className="flex items-center gap-2">
            <div className="w-24 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span className="text-zinc-200">
                  {srv.playing}/{srv.maxPlayers}
                </span>
                <span className="text-zinc-500">{fillPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${cap.bar}`}
                  style={{ width: `${fillPct}%` }}
                />
              </div>
            </div>
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border ${cap.badge}`}
              title={
                freeSlots < requiredSlots && !isFull
                  ? `Only ${freeSlots} open slot(s) for ${requiredSlots} armed account(s)`
                  : undefined
              }
            >
              {isFull ? "Full" : `+${freeSlots} free`}
            </span>
          </div>
        </td>

        {/* Ping Pill (ICMP vs API) */}
        <td className="py-2.5 px-2.5 whitespace-nowrap">
          <div className="flex flex-col items-start gap-0.5">
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border font-mono text-[11px] font-medium ${pingBadgeClass(
                effectivePing
              )}`}
              title={
                isMeasuredPing && srv.ping != null
                  ? `Live ICMP ping: ${effectivePing}ms (Roblox API reported ${srv.ping}ms)`
                  : isMeasuredPing
                  ? `Live ICMP ping: ${effectivePing}ms`
                  : effectivePing != null
                  ? `Roblox API reported ping: ${effectivePing}ms`
                  : "Ping unavailable"
              }
            >
              <span>{effectivePing != null ? `${effectivePing}ms` : "N/A"}</span>
              {effectivePing != null && (
                <span className="text-[9.5px] uppercase tracking-wider opacity-80 font-sans font-semibold">
                  {isMeasuredPing ? "ICMP" : "API"}
                </span>
              )}
            </span>
            {isMeasuredPing && srv.ping != null && (
              <span className="text-[9.5px] font-mono text-zinc-500 pl-0.5">
                API {srv.ping}ms
              </span>
            )}
          </div>
        </td>

        {/* Server FPS Health */}
        <td className="py-2.5 px-2.5 whitespace-nowrap">
          <div className="w-20 space-y-1">
            <div className={`font-mono text-[11px] font-medium ${fps.text}`}>
              {srv.fps != null ? `${srv.fps.toFixed(1)} fps` : "N/A"}
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full rounded-full ${fps.bar}`}
                style={{ width: `${fps.pct}%` }}
              />
            </div>
          </div>
        </td>

        {/* Region & IP */}
        <td className="py-2.5 px-2.5 whitespace-nowrap">
          {regionValid ? (
            <div className="flex flex-col gap-0.5">
              <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-emerald-300">
                <MapPin className="w-3 h-3 shrink-0" />
                <span className="truncate max-w-[140px]" title={srv.region ?? ""}>
                  {srv.region}
                </span>
              </span>
              {srv.ip && (
                <span className="font-mono text-[10px] text-zinc-500 pl-4">
                  {srv.ip}
                </span>
              )}
            </div>
          ) : srv.isVip ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
              <Lock className="w-3 h-3" />
              VIP Private
            </span>
          ) : regionUnavailable ? (
            <div className="flex items-center gap-1.5">
              <span
                className="text-[11px] text-amber-300/80 truncate max-w-[120px]"
                title={srv.region ?? ""}
              >
                {srv.region}
              </span>
              <button
                type="button"
                onClick={() => onProbe(srv)}
                disabled={probing}
                title="Retry region & ICMP probe"
                className="p-1 rounded-md btn-secondary text-zinc-300 disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 ${probing ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onProbe(srv)}
              disabled={probing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-accent-soft text-accent border border-accent hover:brightness-110 disabled:opacity-50 transition-all cursor-pointer"
            >
              {probing ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Probing
                </>
              ) : (
                <>
                  <Radar className="w-3 h-3" />
                  Probe
                </>
              )}
            </button>
          )}
        </td>

        {/* Join Action */}
        <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
          <button
            type="button"
            onClick={() => onJoin(srv)}
            disabled={joining}
            className="btn-primary rounded-lg px-3 py-1.5 text-[11.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {joining ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Play className="w-3 h-3 fill-current" />
            )}
            Join
          </button>
        </td>
      </tr>
    );
  }
);

const ServerCardItem = React.memo<ServerRowItemProps>(
  ({
    item,
    rankIndex,
    isTopBest,
    requiredSlots,
    probing,
    joining,
    copiedKey,
    onProbe,
    onJoin,
    onCopyJobId,
    onCopyJoinCmd,
  }) => {
    const {
      srv,
      effectivePing,
      isMeasuredPing,
      freeSlots,
      fillPct,
      isFull,
      qualityScore,
      regionValid,
      regionUnavailable,
    } = item;
    const cap = capacityTone(isFull, fillPct, freeSlots, requiredSlots);
    const fps = fpsTone(srv.fps);
    const jobCopied = copiedKey === `job:${srv.id}`;
    const cmdCopied = copiedKey === `cmd:${srv.id}`;

    return (
      <div
        className={`rounded-2xl p-3.5 flex flex-col gap-3 ${
          isTopBest ? "glass-card-selected" : "glass-card"
        }`}
      >
        {/* Top Row: Rank, Score, Region/Probe */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {isTopBest ? (
              <span className="accent-badge inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-semibold">
                <Sparkles className="w-3 h-3" />
                #1 Best
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-lg bg-white/[0.05] border border-white/[0.08] font-mono text-[10.5px] text-zinc-400">
                #{rankIndex + 1}
              </span>
            )}
            <span
              className={`font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-lg border ${scoreTone(
                qualityScore,
                isFull
              )}`}
            >
              Score {qualityScore}
            </span>
          </div>

          {regionValid ? (
            <div className="flex flex-col items-end gap-0.5 max-w-[175px]">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/12 border border-emerald-400/25 text-emerald-300 text-[11px] font-medium max-w-full"
                title={`${srv.region ?? ""}${srv.ip ? ` (${srv.ip})` : ""}`}
              >
                <MapPin className="w-3 h-3 shrink-0" />
                <span className="truncate">{srv.region}</span>
              </span>
              {srv.ip && (
                <span className="font-mono text-[10px] text-zinc-500 truncate max-w-full">
                  {srv.ip}
                </span>
              )}
            </div>
          ) : srv.isVip ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/12 border border-amber-400/25 text-amber-300 text-[10.5px] font-medium">
              <Lock className="w-3 h-3" />
              VIP
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onProbe(srv)}
              disabled={probing}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-medium bg-accent-soft text-accent border border-accent hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              {probing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Radar className="w-3 h-3" />
              )}
              {probing ? "Probing" : regionUnavailable ? "Retry" : "Probe"}
            </button>
          )}
        </div>

        {/* Capacity Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-200 font-medium">
              {srv.playing} / {srv.maxPlayers} players
            </span>
            <span
              className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md border ${cap.badge}`}
            >
              {isFull ? "Full" : `+${freeSlots} open`}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${cap.bar}`}
              style={{ width: `${fillPct}%` }}
            />
          </div>
        </div>

        {/* Ping & FPS Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-black/25 border border-white/[0.06] px-2.5 py-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
              Latency
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-mono text-[11px] font-medium ${pingBadgeClass(
                  effectivePing
                )}`}
              >
                {effectivePing != null ? `${effectivePing}ms` : "N/A"}
                {effectivePing != null && (
                  <span className="text-[9px] font-sans font-semibold opacity-80">
                    {isMeasuredPing ? "ICMP" : "API"}
                  </span>
                )}
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-black/25 border border-white/[0.06] px-2.5 py-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500">
              <span>Server FPS</span>
              <span className={`font-mono font-semibold ${fps.text}`}>
                {srv.fps != null ? srv.fps.toFixed(1) : "N/A"}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full rounded-full ${fps.bar}`}
                style={{ width: `${fps.pct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Footer: Job ID, Copy buttons, Join */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
          <div className="flex items-center gap-1 min-w-0">
            <span
              className="font-mono text-[11px] text-zinc-400 truncate"
              title={srv.isVip ? `${srv.vipName ?? "VIP"} (${srv.id})` : srv.id}
            >
              {srv.isVip && srv.vipName
                ? srv.vipName
                : truncateJobId(srv.id)}
            </span>
            <button
              type="button"
              onClick={() => onCopyJobId(srv)}
              title="Copy Job ID"
              className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
            >
              {jobCopied ? (
                <CheckSvg className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onCopyJoinCmd(srv)}
              title="Copy roblox:// join command"
              className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
            >
              {cmdCopied ? (
                <CheckSvg className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Terminal className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onJoin(srv)}
            disabled={joining}
            className="btn-primary rounded-lg px-3 py-1.5 text-[11.5px] font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {joining ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Play className="w-3 h-3 fill-current" />
            )}
            Join
          </button>
        </div>
      </div>
    );
  }
);

export const ServerBrowserView: React.FC<Props> = React.memo(
  ({
    placeId,
    onChangePlaceId,
    favorites,
    recents,
    accounts,
    selectedIds,
    onFavoritesChanged,
    selectedAccountCount,
    onJoinServer,
    onToast,
  }) => {
    // Search & switcher state
    const [searchInput, setSearchInput] = useState(placeId);
    const [searchResults, setSearchResults] = useState<GameSearchItem[]>([]);
    const [showSearchDropdown, setShowSearchDropdown] = useState(false);
    const [searching, setSearching] = useState(false);

    // Direct Job ID sniper state
    const [showJobSniper, setShowJobSniper] = useState(false);
    const [directJobInput, setDirectJobInput] = useState("");

    // Loaded game & multi-page server pool state
    const [loadedPlaceId, setLoadedPlaceId] = useState<number>(0);
    const [loadedPrivate, setLoadedPrivate] = useState(false);
    const [gameName, setGameName] = useState<string | null>(null);
    const [gameIcon, setGameIcon] = useState<string | null>(null);
    const [servers, setServers] = useState<ServerEntry[]>([]);
    const [nextPageCursor, setNextPageCursor] = useState<string | null>(null);
    const [pagesLoaded, setPagesLoaded] = useState(0);
    const [loadingServers, setLoadingServers] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [vipCountHint, setVipCountHint] = useState<number | null>(null);
    const [publicCountHint, setPublicCountHint] = useState<number | null>(null);

    // Server API query options
    const [showPrivate, setShowPrivate] = useState(false);
    const [sortAsc, setSortAsc] = useState(false);
    const [excludeFull, setExcludeFull] = useState(true);

    // Client-side filtering, sorting, and view mode
    const [sortMode, setSortMode] = useState<SortMode>("quality");
    const [viewMode, setViewMode] = useState<ViewMode>("table");
    const [onlyHighFps, setOnlyHighFps] = useState(false);
    const [onlyLowPing, setOnlyLowPing] = useState(false);
    const [onlyProbed, setOnlyProbed] = useState(false);
    const [selectedRegion, setSelectedRegion] = useState<string>("ALL");
    const [filterText, setFilterText] = useState("");
    const deferredFilterText = useDeferredValue(filterText);

    // Probing, batch radar, joining, and copy feedback
    const [probingIds, setProbingIds] = useState<Set<string>>(() => new Set());
    const [scanProgress, setScanProgress] = useState<ScanProgress>({
      active: false,
      done: 0,
      total: 0,
      resolved: 0,
      failed: 0,
    });
    const [joiningKey, setJoiningKey] = useState<string | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    // Refs for cancellation, debounce, sequence fencing, and region cache
    const loadSeqRef = useRef(0);
    const searchSeqRef = useRef(0);
    const suppressAutoSearchRef = useRef(false);
    const searchDebounceRef = useRef<number | null>(null);
    const copiedTimerRef = useRef<number | null>(null);
    const scanRunIdRef = useRef(0);
    const scanAbortRef = useRef<{ cancelled: boolean }>({ cancelled: false });
    const regionCacheRef = useRef<Map<string, CachedRegion>>(new Map());
    const mountedRef = useRef(true);
    const initialAutoLoadedRef = useRef(false);

    // Cancel background timers and scans cleanly on unmount
    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        scanAbortRef.current.cancelled = true;
        scanRunIdRef.current += 1;
        if (searchDebounceRef.current != null) {
          window.clearTimeout(searchDebounceRef.current);
        }
        if (copiedTimerRef.current != null) {
          window.clearTimeout(copiedTimerRef.current);
        }
      };
    }, []);

    // O(1) lookup sets
    const favoriteIds = useMemo(
      () => new Set(favorites.map((f) => f.placeId)),
      [favorites]
    );
    const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

    const uniqueRecents = useMemo(
      () => recents.filter((r) => !favoriteIds.has(r.placeId)),
      [recents, favoriteIds]
    );

    // Armed target accounts matching App.tsx launch resolution
    const armedTarget = useMemo(() => {
      if (selectedIdSet.size > 0) {
        const picked = accounts.filter((a) => selectedIdSet.has(a.id));
        if (picked.length > 0) {
          return {
            accounts: picked,
            count: picked.length,
            isDefaultFallback: false,
          };
        }
      }
      if (selectedAccountCount > 0 && accounts.length > 0) {
        return {
          accounts: accounts.slice(0, Math.min(3, selectedAccountCount)),
          count: selectedAccountCount,
          isDefaultFallback: false,
        };
      }
      if (accounts.length > 0) {
        return {
          accounts: [accounts[0]],
          count: 1,
          isDefaultFallback: true,
        };
      }
      return {
        accounts: [] as AccountView[],
        count: 0,
        isDefaultFallback: false,
      };
    }, [accounts, selectedIdSet, selectedAccountCount]);

    const requiredSlots = Math.max(1, armedTarget.count);

    // Parse current command input
    const parsedInput = useMemo(
      () => parseGameInput(searchInput),
      [searchInput]
    );

    const activePlaceNum = useMemo(() => {
      if (loadedPlaceId > 0) return loadedPlaceId;
      const fromProp = parseInt(placeId.trim(), 10);
      if (Number.isSafeInteger(fromProp) && fromProp > 0) return fromProp;
      return parsedInput.placeId ?? 0;
    }, [loadedPlaceId, placeId, parsedInput.placeId]);

    const isFavorited = activePlaceNum > 0 && favoriteIds.has(activePlaceNum);

    // Fallback game metadata from favorites/recents/search if Roblox details were null
    const resolvedGameMeta = useMemo(() => {
      if (!loadedPlaceId) return { name: null as string | null, icon: null as string | null };
      const fav = favorites.find((f) => f.placeId === loadedPlaceId);
      const rec = recents.find((r) => r.placeId === loadedPlaceId);
      const sr = searchResults.find((g) => g.placeId === loadedPlaceId);
      return {
        name: gameName || fav?.name || rec?.name || sr?.name || `Place #${loadedPlaceId}`,
        icon: gameIcon || fav?.iconUrl || rec?.iconUrl || sr?.iconUrl || null,
      };
    }, [loadedPlaceId, gameName, gameIcon, favorites, recents, searchResults]);

    const markCopied = useCallback((key: string) => {
      setCopiedKey(key);
      if (copiedTimerRef.current != null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1700);
    }, []);

    const cancelActiveScan = useCallback((silent = true) => {
      if (!scanAbortRef.current.cancelled) {
        scanAbortRef.current.cancelled = true;
      }
      scanRunIdRef.current += 1;
      setScanProgress((prev) =>
        prev.active ? { ...prev, active: false } : prev
      );
      setProbingIds((prev) => (prev.size > 0 ? new Set() : prev));
      if (!silent) {
        onToast("info", "Region Scan Cancelled", "Stopped pending probes.");
      }
    }, [onToast]);

    const hydrateCachedRegions = useCallback(
      (pid: number, entries: ServerEntry[]): ServerEntry[] => {
        const now = Date.now();
        const cache = regionCacheRef.current;
        return entries.map((s) => {
          if (s.region) return s;
          const hit = cache.get(`${pid}:${s.id}`);
          if (hit && now - hit.ts < REGION_CACHE_TTL_MS) {
            return {
              ...s,
              ip: hit.data.ip,
              region: hit.data.region,
              measuredPingMs: hit.data.pingMs,
            };
          }
          return s;
        });
      },
      []
    );

    const loadServers = useCallback(
      async (
        pid: number,
        opts?: {
          append?: boolean;
          cursor?: string | null;
          asc?: boolean;
          noFull?: boolean;
          priv?: boolean;
          fallbackName?: string | null;
          fallbackIcon?: string | null;
        }
      ) => {
        if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return;
        const append = opts?.append ?? false;
        const cursor = opts?.cursor ?? null;
        const asc = opts?.asc ?? sortAsc;
        const noFull = opts?.noFull ?? excludeFull;
        const priv = opts?.priv ?? showPrivate;

        if (!append) {
          cancelActiveScan(true);
          setLoadingServers(true);
          setSelectedRegion("ALL");
        } else {
          setLoadingMore(true);
        }

        const seq = ++loadSeqRef.current;
        try {
          const page = await api.fetchServers({
            placeId: pid,
            sortAsc: asc,
            cursor,
            excludeFull: noFull,
            privateServers: priv,
          });
          if (!mountedRef.current || seq !== loadSeqRef.current) return;

          const hydrated = hydrateCachedRegions(page.placeId, page.servers);
          setLoadedPlaceId(page.placeId);
          setLoadedPrivate(priv);
          setGameName(page.gameName ?? opts?.fallbackName ?? null);
          setGameIcon(page.gameIcon ?? opts?.fallbackIcon ?? null);
          setNextPageCursor(page.nextPageCursor);

          if (append) {
            setServers((prev) => {
              const seen = new Set(prev.map((s) => s.id));
              const merged = [...prev];
              for (const s of hydrated) {
                if (merged.length >= MAX_SERVER_POOL) break;
                if (!seen.has(s.id)) {
                  seen.add(s.id);
                  merged.push(s);
                }
              }
              return merged;
            });
            setPagesLoaded((p) => p + 1);
          } else {
            const capped = hydrated.slice(0, MAX_SERVER_POOL);
            setServers(capped);
            setPagesLoaded(1);
          }
        } catch (err) {
          if (!mountedRef.current || seq !== loadSeqRef.current) return;
          onToast("error", "Could not fetch servers", String(err));
        } finally {
          if (mountedRef.current && seq === loadSeqRef.current) {
            setLoadingServers(false);
            setLoadingMore(false);
          }
        }
      },
      [
        sortAsc,
        excludeFull,
        showPrivate,
        cancelActiveScan,
        hydrateCachedRegions,
        onToast,
      ]
    );

    // Keep Public / VIP tab count badges cleanly in sync without impure state updaters
    useEffect(() => {
      if (loadedPlaceId <= 0) return;
      if (loadedPrivate) {
        setVipCountHint(servers.length);
      } else {
        setPublicCountHint(servers.length);
      }
    }, [loadedPlaceId, loadedPrivate, servers.length]);

    // Auto-load initial Place ID on first mount if already armed
    useEffect(() => {
      if (initialAutoLoadedRef.current) return;
      const initialNum = parseInt(placeId.trim(), 10);
      if (Number.isSafeInteger(initialNum) && initialNum > 0) {
        initialAutoLoadedRef.current = true;
        suppressAutoSearchRef.current = true;
        setSearchInput(String(initialNum));
        void loadServers(initialNum);
      }
    }, [placeId, loadServers]);

    // Sync external placeId updates into input when switching from another view
    useEffect(() => {
      const num = parseInt(placeId.trim(), 10);
      if (
        Number.isSafeInteger(num) &&
        num > 0 &&
        num !== loadedPlaceId &&
        initialAutoLoadedRef.current
      ) {
        suppressAutoSearchRef.current = true;
        setSearchInput(String(num));
      }
    }, [placeId, loadedPlaceId]);

    const runGameSearch = useCallback(
      async (query: string) => {
        const trimmed = query.trim();
        if (trimmed.length < 2) {
          setSearchResults([]);
          setShowSearchDropdown(false);
          return;
        }
        const seq = ++searchSeqRef.current;
        setSearching(true);
        try {
          const items = await api.searchGames(trimmed);
          if (!mountedRef.current || seq !== searchSeqRef.current) return;
          setSearchResults(items);
          setShowSearchDropdown(true);
        } catch (err) {
          if (!mountedRef.current || seq !== searchSeqRef.current) return;
          onToast("error", "Game search failed", String(err));
        } finally {
          if (mountedRef.current && seq === searchSeqRef.current) {
            setSearching(false);
          }
        }
      },
      [onToast]
    );

    // Debounced live search when typing a game keyword
    useEffect(() => {
      if (suppressAutoSearchRef.current) {
        suppressAutoSearchRef.current = false;
        return;
      }
      if (searchDebounceRef.current != null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      const trimmed = searchInput.trim();
      if (trimmed.length < 2 || parsedInput.source !== "keyword") {
        if (trimmed.length === 0) {
          setSearchResults([]);
          setShowSearchDropdown(false);
        }
        return;
      }
      searchDebounceRef.current = window.setTimeout(() => {
        void runGameSearch(trimmed);
      }, 380);
      return () => {
        if (searchDebounceRef.current != null) {
          window.clearTimeout(searchDebounceRef.current);
        }
      };
    }, [searchInput, parsedInput.source, runGameSearch]);

    const selectPlaceAndLoad = useCallback(
      (
        pid: number,
        meta?: { name?: string | null; icon?: string | null; extractedJobId?: string | null }
      ) => {
        suppressAutoSearchRef.current = true;
        setSearchInput(String(pid));
        setShowSearchDropdown(false);
        onChangePlaceId(String(pid));
        setVipCountHint(null);
        setPublicCountHint(null);
        if (meta?.extractedJobId) {
          setDirectJobInput(meta.extractedJobId);
          setShowJobSniper(true);
        }
        void loadServers(pid, {
          append: false,
          fallbackName: meta?.name ?? null,
          fallbackIcon: meta?.icon ?? null,
        });
      },
      [onChangePlaceId, loadServers]
    );

    const handleCommandSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (searchDebounceRef.current != null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      const trimmed = searchInput.trim();
      if (!trimmed) return;

      const parsed = parseGameInput(trimmed);
      if (parsed.placeId) {
        if (parsed.source === "url" || parsed.source === "uri") {
          onToast(
            "info",
            `Extracted Place #${parsed.placeId}`,
            parsed.jobId
              ? "Detected Job ID from link and opened Direct Job Join."
              : "Loading live server list."
          );
        }
        selectPlaceAndLoad(parsed.placeId, { extractedJobId: parsed.jobId });
        return;
      }

      await runGameSearch(trimmed);
    };

    const handleSearchInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData.getData("text");
      if (!pasted) return;
      const parsed = parseGameInput(pasted);
      if (parsed.placeId && (parsed.source === "url" || parsed.source === "uri")) {
        e.preventDefault();
        onToast(
          "info",
          `Extracted Place #${parsed.placeId}`,
          parsed.jobId
            ? "Auto-filled Job ID from pasted Roblox link."
            : "Loading servers from pasted Roblox URL."
        );
        selectPlaceAndLoad(parsed.placeId, { extractedJobId: parsed.jobId });
      }
    };

    const handleSelectSearchCard = useCallback(
      (g: GameSearchItem) => {
        selectPlaceAndLoad(g.placeId, { name: g.name, icon: g.iconUrl });
      },
      [selectPlaceAndLoad]
    );

    const handleToggleFavorite = useCallback(
      async (pid: number) => {
        if (!pid || pid <= 0) return;
        try {
          if (favoriteIds.has(pid)) {
            const updated = await api.removeFavorite(pid);
            onFavoritesChanged(updated);
            onToast("info", "Removed Favorite", `Unpinned Place #${pid}`);
          } else {
            const updated = await api.addFavorite(pid);
            onFavoritesChanged(updated);
            onToast("success", "Pinned to Favorites", `Saved Place #${pid}`);
          }
        } catch (err) {
          onToast("error", "Favorites update failed", String(err));
        }
      },
      [favoriteIds, onFavoritesChanged, onToast]
    );

    // Single-server region & ICMP ping probe
    const handleProbeSingle = useCallback(
      async (srv: ServerEntry) => {
        if (!loadedPlaceId || srv.isVip) return;
        const targetPlace = loadedPlaceId;
        setProbingIds((prev) => {
          const next = new Set(prev);
          next.add(srv.id);
          return next;
        });
        try {
          const res = await api.resolveServerRegion(targetPlace, srv.id);
          regionCacheRef.current.set(`${targetPlace}:${srv.id}`, {
            ts: Date.now(),
            data: res,
          });
          if (!mountedRef.current) return;
          setServers((prev) =>
            prev.map((s) =>
              s.id === srv.id
                ? {
                    ...s,
                    ip: res.ip,
                    region: res.region,
                    measuredPingMs: res.pingMs,
                  }
                : s
            )
          );
        } catch (err) {
          onToast("error", "Region lookup failed", String(err));
        } finally {
          if (mountedRef.current) {
            setProbingIds((prev) => {
              if (!prev.has(srv.id)) return prev;
              const next = new Set(prev);
              next.delete(srv.id);
              return next;
            });
          }
        }
      },
      [loadedPlaceId, onToast]
    );

    // Bounded concurrency worker pool (4 workers) for Batch Region & Ping Scanner
    const handleBatchScan = useCallback(async () => {
      if (!loadedPlaceId || showPrivate) return;
      if (accounts.length === 0) {
        onToast(
          "error",
          "Account Required",
          "Add at least one valid account to resolve server regions and live ICMP ping."
        );
        return;
      }

      const targets = servers.filter(
        (s) => !s.isVip && (!s.region || isRegionUnavailable(s.region))
      );
      if (targets.length === 0) {
        onToast(
          "info",
          "All Servers Probed",
          "Every loaded public server already has region and ping data."
        );
        return;
      }

      cancelActiveScan(true);
      const runId = ++scanRunIdRef.current;
      const abortToken = { cancelled: false };
      scanAbortRef.current = abortToken;
      const targetPlace = loadedPlaceId;

      setScanProgress({
        active: true,
        done: 0,
        total: targets.length,
        resolved: 0,
        failed: 0,
      });

      let nextIndex = 0;
      let doneCount = 0;
      let resolvedCount = 0;
      let failedCount = 0;
      let authAborted = false;

      const worker = async () => {
        while (true) {
          if (
            abortToken.cancelled ||
            !mountedRef.current ||
            scanRunIdRef.current !== runId
          ) {
            return;
          }
          const idx = nextIndex++;
          if (idx >= targets.length) return;
          const srv = targets[idx];

          setProbingIds((prev) => {
            const next = new Set(prev);
            next.add(srv.id);
            return next;
          });

          try {
            const res = await api.resolveServerRegion(targetPlace, srv.id);
            regionCacheRef.current.set(`${targetPlace}:${srv.id}`, {
              ts: Date.now(),
              data: res,
            });
            if (
              !abortToken.cancelled &&
              mountedRef.current &&
              scanRunIdRef.current === runId
            ) {
              setServers((prev) =>
                prev.map((s) =>
                  s.id === srv.id
                    ? {
                        ...s,
                        ip: res.ip,
                        region: res.region,
                        measuredPingMs: res.pingMs,
                      }
                    : s
                )
              );
              if (isRegionValid(res.region)) {
                resolvedCount += 1;
              } else {
                failedCount += 1;
              }
            }
          } catch (err) {
            failedCount += 1;
            const msg = String(err);
            if (
              msg.toLowerCase().includes("valid account") &&
              !authAborted
            ) {
              authAborted = true;
              abortToken.cancelled = true;
              if (mountedRef.current && scanRunIdRef.current === runId) {
                onToast("error", "Region Scan Stopped", msg);
              }
            }
          } finally {
            doneCount += 1;
            if (mountedRef.current && scanRunIdRef.current === runId) {
              setProbingIds((prev) => {
                if (!prev.has(srv.id)) return prev;
                const next = new Set(prev);
                next.delete(srv.id);
                return next;
              });
              setScanProgress({
                active: !abortToken.cancelled && doneCount < targets.length,
                done: doneCount,
                total: targets.length,
                resolved: resolvedCount,
                failed: failedCount,
              });
            }
          }
        }
      };

      const poolSize = Math.min(SCAN_CONCURRENCY, targets.length);
      await Promise.all(Array.from({ length: poolSize }, () => worker()));

      if (mountedRef.current && scanRunIdRef.current === runId) {
        setScanProgress({
          active: false,
          done: doneCount,
          total: targets.length,
          resolved: resolvedCount,
          failed: failedCount,
        });
        setProbingIds(new Set());
        if (!abortToken.cancelled && !authAborted) {
          onToast(
            "success",
            "Region & Ping Scan Complete",
            `Resolved ${resolvedCount} of ${targets.length} server(s).`
          );
        }
      }
    }, [loadedPlaceId, showPrivate, accounts.length, servers, cancelActiveScan, onToast]);

    // Enrich all loaded servers with score, capacity, effective ping, and region code
    const enrichedServers = useMemo<EnrichedServer[]>(() => {
      return servers.map((srv) => {
        const effectivePing = getEffectivePing(srv);
        const isMeasuredPing =
          srv.measuredPingMs != null && Number.isFinite(srv.measuredPingMs);
        const freeSlots = Math.max(0, srv.maxPlayers - srv.playing);
        const fillPct =
          srv.maxPlayers > 0
            ? Math.min(100, Math.round((srv.playing / srv.maxPlayers) * 100))
            : 0;
        const isFull = srv.maxPlayers > 0 && freeSlots === 0;
        const qualityScore = computeQualityScore(srv, requiredSlots);
        const regionValid = isRegionValid(srv.region);
        const regionUnavailable = isRegionUnavailable(srv.region);
        const countryCode = extractCountryCode(srv.region);

        return {
          srv,
          effectivePing,
          isMeasuredPing,
          freeSlots,
          fillPct,
          isFull,
          qualityScore,
          countryCode,
          regionValid,
          regionUnavailable,
        };
      });
    }, [servers, requiredSlots]);

    // Hero telemetry stats + Smart Join candidates
    const poolAnalytics = useMemo(() => {
      let totalPlayers = 0;
      let openCount = 0;
      let bestPing: number | null = null;
      let bestPingMeasured = false;
      let fpsSum = 0;
      let fpsCount = 0;
      let probedValidCount = 0;
      let unprobedCount = 0;
      let unavailableCount = 0;

      let bestServer: EnrichedServer | null = null;
      let smallestServer: EnrichedServer | null = null;
      let lowestPingServer: EnrichedServer | null = null;

      for (const item of enrichedServers) {
        const { srv, effectivePing, isMeasuredPing, isFull, regionValid, regionUnavailable } = item;
        totalPlayers += srv.playing;
        if (!isFull) openCount += 1;

        if (effectivePing != null) {
          if (
            bestPing == null ||
            effectivePing < bestPing ||
            (effectivePing === bestPing && isMeasuredPing && !bestPingMeasured)
          ) {
            bestPing = effectivePing;
            bestPingMeasured = isMeasuredPing;
          }
        }

        if (srv.fps != null && Number.isFinite(srv.fps)) {
          fpsSum += srv.fps;
          fpsCount += 1;
        }

        if (!srv.isVip) {
          if (regionValid) probedValidCount += 1;
          else if (regionUnavailable) unavailableCount += 1;
          else unprobedCount += 1;
        }

        // Smart Join picks only consider open public servers
        if (!srv.isVip && !isFull) {
          if (
            !bestServer ||
            item.qualityScore > bestServer.qualityScore ||
            (item.qualityScore === bestServer.qualityScore &&
              (effectivePing ?? 9999) < (bestServer.effectivePing ?? 9999))
          ) {
            bestServer = item;
          }

          if (
            !smallestServer ||
            srv.playing < smallestServer.srv.playing ||
            (srv.playing === smallestServer.srv.playing &&
              item.qualityScore > smallestServer.qualityScore)
          ) {
            smallestServer = item;
          }

          if (effectivePing != null) {
            if (
              !lowestPingServer ||
              effectivePing < (lowestPingServer.effectivePing ?? 99999) ||
              (effectivePing === lowestPingServer.effectivePing &&
                isMeasuredPing &&
                !lowestPingServer.isMeasuredPing) ||
              (effectivePing === lowestPingServer.effectivePing &&
                isMeasuredPing === lowestPingServer.isMeasuredPing &&
                (srv.fps ?? 0) > (lowestPingServer.srv.fps ?? 0))
            ) {
              lowestPingServer = item;
            }
          }
        }
      }

      return {
        totalPlayers,
        openCount,
        bestPing,
        bestPingMeasured,
        avgFps: fpsCount > 0 ? fpsSum / fpsCount : null,
        probedValidCount,
        unprobedCount,
        unavailableCount,
        scannableCount: unprobedCount + unavailableCount,
        bestServer,
        smallestServer,
        lowestPingServer,
      };
    }, [enrichedServers]);

    // Dynamic Region Filter Pills auto-extracted from resolved regions
    const regionPills = useMemo<RegionPill[]>(() => {
      const counts = new Map<string, number>();
      let euTotal = 0;
      const euCountries = new Set<string>();
      let totalValid = 0;

      for (const item of enrichedServers) {
        if (!item.countryCode) continue;
        totalValid += 1;
        counts.set(item.countryCode, (counts.get(item.countryCode) ?? 0) + 1);
        if (EU_COUNTRY_CODES.has(item.countryCode)) {
          euTotal += 1;
          euCountries.add(item.countryCode);
        }
      }

      if (totalValid === 0) return [];

      const pills: RegionPill[] = [
        { code: "ALL", label: "All", count: enrichedServers.length },
      ];
      if (euCountries.size >= 2) {
        pills.push({ code: "EU", label: "EU", count: euTotal });
      }
      const sortedCodes = Array.from(counts.entries()).sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0]);
      });
      for (const [code, count] of sortedCodes) {
        pills.push({ code, label: code, count });
      }
      return pills;
    }, [enrichedServers]);

    // Reset region filter if the active region disappears after refresh/game switch
    useEffect(() => {
      if (
        selectedRegion !== "ALL" &&
        !regionPills.some((p) => p.code === selectedRegion)
      ) {
        setSelectedRegion("ALL");
      }
    }, [regionPills, selectedRegion]);

    // Filter + instant client-side sort
    const visibleServers = useMemo(() => {
      const needle = deferredFilterText.trim().toLowerCase();

      const filtered = enrichedServers.filter((item) => {
        if (excludeFull && item.isFull) return false;
        if (onlyHighFps && (item.srv.fps == null || item.srv.fps < 55)) {
          return false;
        }
        if (
          onlyLowPing &&
          (item.effectivePing == null || item.effectivePing >= 100)
        ) {
          return false;
        }
        if (onlyProbed && !item.regionValid) return false;

        if (selectedRegion !== "ALL") {
          if (!item.countryCode) return false;
          if (selectedRegion === "EU") {
            if (!EU_COUNTRY_CODES.has(item.countryCode)) return false;
          } else if (item.countryCode !== selectedRegion) {
            return false;
          }
        }

        if (needle) {
          const hayId = item.srv.id.toLowerCase();
          const hayRegion = (item.srv.region ?? "").toLowerCase();
          const hayIp = (item.srv.ip ?? "").toLowerCase();
          const hayVip = (item.srv.vipName ?? "").toLowerCase();
          if (
            !hayId.includes(needle) &&
            !hayRegion.includes(needle) &&
            !hayIp.includes(needle) &&
            !hayVip.includes(needle)
          ) {
            return false;
          }
        }

        return true;
      });

      const sorted = [...filtered];
      sorted.sort((a, b) => {
        switch (sortMode) {
          case "quality": {
            if (b.qualityScore !== a.qualityScore) {
              return b.qualityScore - a.qualityScore;
            }
            return (a.effectivePing ?? 99999) - (b.effectivePing ?? 99999);
          }
          case "ping": {
            const pa = a.effectivePing ?? 99999;
            const pb = b.effectivePing ?? 99999;
            if (pa !== pb) return pa - pb;
            if (a.isMeasuredPing !== b.isMeasuredPing) {
              return a.isMeasuredPing ? -1 : 1;
            }
            return b.qualityScore - a.qualityScore;
          }
          case "fps": {
            const fa = a.srv.fps ?? -1;
            const fb = b.srv.fps ?? -1;
            if (fb !== fa) return fb - fa;
            return b.qualityScore - a.qualityScore;
          }
          case "players-asc": {
            if (a.srv.playing !== b.srv.playing) {
              return a.srv.playing - b.srv.playing;
            }
            return b.qualityScore - a.qualityScore;
          }
          case "players-desc": {
            if (b.srv.playing !== a.srv.playing) {
              return b.srv.playing - a.srv.playing;
            }
            return b.qualityScore - a.qualityScore;
          }
          case "open-slots": {
            if (b.freeSlots !== a.freeSlots) return b.freeSlots - a.freeSlots;
            return b.qualityScore - a.qualityScore;
          }
          default:
            return 0;
        }
      });

      return sorted;
    }, [
      enrichedServers,
      deferredFilterText,
      excludeFull,
      onlyHighFps,
      onlyLowPing,
      onlyProbed,
      selectedRegion,
      sortMode,
    ]);

    const hasActiveFilters =
      onlyHighFps ||
      onlyLowPing ||
      onlyProbed ||
      selectedRegion !== "ALL" ||
      filterText.trim().length > 0;

    const resetFilters = useCallback(() => {
      setOnlyHighFps(false);
      setOnlyLowPing(false);
      setOnlyProbed(false);
      setSelectedRegion("ALL");
      setFilterText("");
      if (
        excludeFull &&
        servers.length > 0 &&
        servers.every((s) => s.maxPlayers > 0 && s.playing >= s.maxPlayers)
      ) {
        setExcludeFull(false);
      }
    }, [excludeFull, servers]);

    // Join handlers
    const executeJoin = useCallback(
      async (
        key: string,
        pid: number,
        jobId?: string,
        vipAccess?: string
      ) => {
        if (!pid || pid <= 0) {
          onToast("error", "No Place ID", "Select a game or enter a Place ID first.");
          return;
        }
        setJoiningKey(key);
        try {
          await onJoinServer(pid, jobId, vipAccess);
        } catch (err) {
          onToast("error", "Launch failed", String(err));
        } finally {
          if (mountedRef.current) {
            setJoiningKey((cur) => (cur === key ? null : cur));
          }
        }
      },
      [onJoinServer, onToast]
    );

    const handleJoinRow = useCallback(
      (srv: ServerEntry) => {
        if (!loadedPlaceId) return;
        void executeJoin(
          srv.id,
          loadedPlaceId,
          srv.isVip ? undefined : srv.id,
          srv.accessCode ?? undefined
        );
      },
      [loadedPlaceId, executeJoin]
    );

    const handleDirectJobSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = parseDirectJobInput(directJobInput);
      const targetPlace = parsed.placeId ?? activePlaceNum;
      if (!targetPlace || targetPlace <= 0) {
        onToast(
          "error",
          "Place ID Required",
          "Enter or load a Place ID first, or paste a full roblox://placeId=...&gameInstanceId=... URI."
        );
        return;
      }
      if (!parsed.jobId) {
        onToast("error", "Job ID Required", "Enter a Job UUID to join directly.");
        return;
      }
      if (parsed.placeId && parsed.placeId !== loadedPlaceId) {
        onChangePlaceId(String(parsed.placeId));
      }
      await executeJoin("direct", targetPlace, parsed.jobId);
    };

    const handlePasteDirectJob = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text.trim()) {
          setDirectJobInput(text.trim());
        }
      } catch {
        onToast("info", "Clipboard Unavailable", "Paste directly with Ctrl+V.");
      }
    };

    const handleCopyJobId = useCallback(
      async (srv: ServerEntry) => {
        const ok = await copyTextSafe(srv.id);
        if (ok) {
          markCopied(`job:${srv.id}`);
          onToast(
            "success",
            srv.isVip ? "VIP ID Copied" : "Job ID Copied",
            truncateJobId(srv.id)
          );
        } else {
          onToast("error", "Copy Failed", "Clipboard access was blocked.");
        }
      },
      [markCopied, onToast]
    );

    const handleCopyJoinCmd = useCallback(
      async (srv: ServerEntry) => {
        if (!loadedPlaceId) return;
        const cmd = srv.isVip
          ? srv.accessCode
            ? `https://www.roblox.com/games/${loadedPlaceId}?privateServerLinkCode=${srv.accessCode}`
            : `https://www.roblox.com/games/${loadedPlaceId}`
          : `roblox://placeId=${loadedPlaceId}&gameInstanceId=${srv.id}`;
        const ok = await copyTextSafe(cmd);
        if (ok) {
          markCopied(`cmd:${srv.id}`);
          onToast("success", "Join Command Copied", cmd);
        } else {
          onToast("error", "Copy Failed", "Clipboard access was blocked.");
        }
      },
      [loadedPlaceId, markCopied, onToast]
    );

    const handleCopyPlaceId = useCallback(async () => {
      if (!loadedPlaceId) return;
      const ok = await copyTextSafe(String(loadedPlaceId));
      if (ok) {
        markCopied(`place:${loadedPlaceId}`);
        onToast("success", "Place ID Copied", `Place #${loadedPlaceId}`);
      }
    }, [loadedPlaceId, markCopied, onToast]);

    const handleSwitchMode = (priv: boolean) => {
      if (priv === showPrivate) return;
      setShowPrivate(priv);
      if (activePlaceNum > 0) {
        void loadServers(activePlaceNum, { append: false, priv });
      }
    };

    const handleToggleApiOrder = () => {
      const nextAsc = !sortAsc;
      setSortAsc(nextAsc);
      if (activePlaceNum > 0) {
        void loadServers(activePlaceNum, { append: false, asc: nextAsc });
      }
    };

    const handleToggleExcludeFull = () => {
      const next = !excludeFull;
      setExcludeFull(next);
      if (
        !next &&
        loadedPlaceId > 0 &&
        !showPrivate &&
        servers.length > 0 &&
        servers.every((s) => s.maxPlayers <= 0 || s.playing < s.maxPlayers)
      ) {
        void loadServers(loadedPlaceId, { append: false, noFull: false });
      }
    };

    const bestServerId = poolAnalytics.bestServer?.srv.id ?? null;
    const scanPct =
      scanProgress.total > 0
        ? Math.min(100, Math.round((scanProgress.done / scanProgress.total) * 100))
        : 0;

    return (
      <div className="space-y-4">
        {/* Top Command Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">
              Server Browser
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Smart experience switcher, concurrent ICMP region radar, quality ranking, and 1-click multi-account join.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowJobSniper((v) => !v)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                showJobSniper ? "accent-tab-active" : "btn-secondary"
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              Direct Job Join
            </button>

            {/* Armed Launch Target Pill */}
            <div
              className={`rounded-xl px-3 py-1.5 text-xs border flex items-center gap-2 ${
                armedTarget.count === 0
                  ? "bg-amber-500/12 border-amber-400/30 text-amber-200"
                  : "accent-badge"
              }`}
              title={
                armedTarget.accounts.length > 0
                  ? armedTarget.accounts
                      .map((a) => a.alias || a.username)
                      .join(", ")
                  : "Add an account in Accounts to launch servers"
              }
            >
              {armedTarget.accounts.length > 0 ? (
                <div className="flex -space-x-1.5">
                  {armedTarget.accounts.slice(0, 3).map((acc) =>
                    acc.avatarUrl ? (
                      <img
                        key={acc.id}
                        src={acc.avatarUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-4 h-4 rounded-full object-cover ring-1 ring-black/70"
                      />
                    ) : (
                      <span
                        key={acc.id}
                        className="w-4 h-4 rounded-full bg-white/15 ring-1 ring-black/70 flex items-center justify-center text-[9px] font-semibold uppercase"
                      >
                        {(acc.alias || acc.username).slice(0, 1)}
                      </span>
                    )
                  )}
                </div>
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span className="font-medium">
                {armedTarget.count === 0
                  ? "No accounts armed"
                  : armedTarget.isDefaultFallback
                  ? `${armedTarget.accounts[0].alias || armedTarget.accounts[0].username} (default)`
                  : armedTarget.count === 1 && armedTarget.accounts[0]
                  ? `${armedTarget.accounts[0].alias || armedTarget.accounts[0].username}`
                  : `${armedTarget.count} selected accounts`}
              </span>
            </div>
          </div>
        </div>

        {/* Smart Game Switcher & Quick-Pick Bar */}
        <div className="glass-panel rounded-2xl p-4 space-y-3">
          <form onSubmit={handleCommandSubmit} className="flex flex-wrap sm:flex-nowrap gap-2">
            <div className="relative flex-1 min-w-[240px]">
              {parsedInput.source === "url" || parsedInput.source === "uri" ? (
                <Link2 className="w-4 h-4 text-accent absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              ) : parsedInput.source === "numeric" ? (
                <Hash className="w-4 h-4 text-accent absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              ) : (
                <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}

              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onPaste={handleSearchInputPaste}
                onFocus={() => {
                  if (searchResults.length > 0 && parsedInput.source === "keyword") {
                    setShowSearchDropdown(true);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setShowSearchDropdown(false);
                  }
                }}
                placeholder="Search Roblox games, paste https://www.roblox.com/games/... URL, or enter Place ID..."
                className="obsidian-input w-full rounded-xl pl-10 pr-36 py-2.5 text-xs"
              />

              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                {parsedInput.placeId && (
                  <span className="accent-badge px-2 py-0.5 rounded-md font-mono text-[10px] font-medium">
                    #{parsedInput.placeId}
                  </span>
                )}
                {searching && (
                  <Loader2 className="w-3.5 h-3.5 text-accent animate-spin" />
                )}
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput("");
                      setSearchResults([]);
                      setShowSearchDropdown(false);
                    }}
                    title="Clear input"
                    className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={searching || loadingServers || !searchInput.trim()}
              className="btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {parsedInput.placeId ? (
                <>
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loadingServers ? "animate-spin" : ""}`}
                  />
                  Load Servers
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" />
                  {searching ? "Searching..." : "Search Games"}
                </>
              )}
            </button>

            {loadedPlaceId > 0 && (
              <button
                type="button"
                onClick={() => void loadServers(loadedPlaceId, { append: false })}
                disabled={loadingServers}
                title="Refresh current server pool"
                className="btn-secondary rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingServers ? "animate-spin" : ""}`}
                />
                Refresh
              </button>
            )}
          </form>

          {/* Direct Job ID Sniper Bar */}
          {showJobSniper && (
            <form
              onSubmit={handleDirectJobSubmit}
              className="rounded-xl p-3 bg-accent-soft border border-accent flex flex-wrap items-center gap-2"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-accent shrink-0">
                <Crosshair className="w-3.5 h-3.5" />
                <span>Direct Job Sniper</span>
              </div>
              <input
                value={directJobInput}
                onChange={(e) => setDirectJobInput(e.target.value)}
                placeholder="Paste Job UUID or roblox://placeId=...&gameInstanceId=... URI"
                className="obsidian-input flex-1 min-w-[220px] rounded-lg px-3 py-1.5 text-xs font-mono"
              />
              {activePlaceNum > 0 && (
                <span className="font-mono text-[10.5px] text-zinc-300 px-2 py-1 rounded-lg bg-black/30 border border-white/[0.08]">
                  Place #{activePlaceNum}
                </span>
              )}
              <button
                type="button"
                onClick={handlePasteDirectJob}
                className="btn-secondary rounded-lg px-2.5 py-1.5 text-[11px] font-medium cursor-pointer"
              >
                Paste
              </button>
              <button
                type="submit"
                disabled={joiningKey === "direct" || !directJobInput.trim()}
                className="btn-primary rounded-lg px-3 py-1.5 text-[11.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {joiningKey === "direct" ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                Join Job
              </button>
              <button
                type="button"
                onClick={() => setShowJobSniper(false)}
                title="Close Job Sniper"
                className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {/* Live Game Search Results Dropdown Cards */}
          {showSearchDropdown && searchResults.length > 0 && (
            <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-zinc-400">
                  Search Matches ({searchResults.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowSearchDropdown(false)}
                  className="text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  Hide
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-[280px] overflow-y-auto pr-1">
                {searchResults.slice(0, 12).map((g) => (
                  <SearchResultCard
                    key={g.placeId}
                    game={g}
                    isActive={g.placeId === loadedPlaceId}
                    isFavorited={favoriteIds.has(g.placeId)}
                    onSelect={handleSelectSearchCard}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Quick-Pick Horizontal Strip: Pinned Favorites + Recent Games */}
          {(favorites.length > 0 || uniqueRecents.length > 0) && (
            <div className="flex items-center gap-2 overflow-x-auto pt-2 border-t border-white/[0.06] pb-0.5">
              {favorites.length > 0 && (
                <>
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-amber-300/80 shrink-0">
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                    Pinned
                  </span>
                  {favorites.map((f) => {
                    const active = f.placeId === loadedPlaceId;
                    return (
                      <div
                        key={`fav-${f.placeId}`}
                        className={`inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-xl border shrink-0 transition-colors ${
                          active
                            ? "accent-tab-active"
                            : "bg-white/[0.04] border-white/[0.08] hover:border-white/[0.18]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            selectPlaceAndLoad(f.placeId, {
                              name: f.name,
                              icon: f.iconUrl,
                            })
                          }
                          className="inline-flex items-center gap-1.5 text-xs text-zinc-100 font-medium cursor-pointer"
                        >
                          {f.iconUrl ? (
                            <img
                              src={f.iconUrl}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="w-5 h-5 rounded-md object-cover shrink-0"
                            />
                          ) : (
                            <RobloxTileSvg className="w-4 h-4 text-accent shrink-0" />
                          )}
                          <span className="max-w-[140px] truncate">{f.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleFavorite(f.placeId)}
                          title="Unpin favorite"
                          className="text-zinc-500 hover:text-rose-400 p-0.5 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}

              {favorites.length > 0 && uniqueRecents.length > 0 && (
                <span className="h-4 w-px bg-white/10 shrink-0 mx-0.5" />
              )}

              {uniqueRecents.length > 0 && (
                <>
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 shrink-0">
                    <Clock className="w-3 h-3" />
                    Recent
                  </span>
                  {uniqueRecents.slice(0, 8).map((r) => {
                    const active = r.placeId === loadedPlaceId;
                    return (
                      <button
                        key={`rec-${r.placeId}`}
                        type="button"
                        onClick={() =>
                          selectPlaceAndLoad(r.placeId, {
                            name: r.name,
                            icon: r.iconUrl,
                          })
                        }
                        className={`inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-xl border text-xs font-medium shrink-0 transition-colors cursor-pointer ${
                          active
                            ? "accent-tab-active"
                            : "bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:text-white hover:border-white/[0.18]"
                        }`}
                      >
                        {r.iconUrl ? (
                          <img
                            src={r.iconUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="w-5 h-5 rounded-md object-cover shrink-0"
                          />
                        ) : (
                          <RobloxTileSvg className="w-4 h-4 text-zinc-400 shrink-0" />
                        )}
                        <span className="max-w-[130px] truncate">{r.name}</span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </div>

        {/* Rich Game Hero Banner & 1-Click Smart Join Deck */}
        {loadedPlaceId > 0 && (
          <div className="glass-panel rounded-2xl overflow-hidden">
            <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06]">
              {/* Left: Cover Artwork + Title + Quick Meta */}
              <div className="flex items-center gap-4 min-w-0">
                {resolvedGameMeta.icon ? (
                  <img
                    src={resolvedGameMeta.icon}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="w-16 h-16 rounded-2xl object-cover shrink-0 ring-1 ring-white/15 shadow-lg"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-accent-soft border border-accent flex items-center justify-center text-accent shrink-0">
                    <RobloxTileSvg className="w-8 h-8" />
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-semibold text-white tracking-tight truncate max-w-[380px]">
                      {resolvedGameMeta.name}
                    </h2>
                    <span
                      className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-lg border ${
                        showPrivate
                          ? "bg-amber-500/15 border-amber-400/30 text-amber-200"
                          : "accent-badge"
                      }`}
                    >
                      {showPrivate ? "VIP Servers" : "Public Pool"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <button
                      type="button"
                      onClick={handleCopyPlaceId}
                      title="Copy Place ID"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] font-mono text-[11px] text-zinc-300 transition-colors cursor-pointer"
                    >
                      <span>Place #{loadedPlaceId}</span>
                      {copiedKey === `place:${loadedPlaceId}` ? (
                        <CheckSvg className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3 text-zinc-500" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleFavorite(loadedPlaceId)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        isFavorited
                          ? "bg-amber-500/15 border-amber-400/35 text-amber-200"
                          : "btn-secondary"
                      }`}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          isFavorited
                            ? "text-amber-400 fill-amber-400"
                            : "text-zinc-400"
                        }`}
                      />
                      {isFavorited ? "Favorited" : "Favorite"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right: Live Loaded-Server Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
                <div className="rounded-xl bg-black/25 border border-white/[0.07] px-3 py-2 min-w-[104px]">
                  <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-500">
                    <Layers className="w-3 h-3" />
                    Servers
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-white">
                    {servers.length}
                    <span className="text-[11px] font-normal text-zinc-400 ml-1">
                      ({poolAnalytics.openCount} open)
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-black/25 border border-white/[0.07] px-3 py-2 min-w-[104px]">
                  <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-500">
                    <Users className="w-3 h-3" />
                    Players
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-white">
                    {poolAnalytics.totalPlayers.toLocaleString()}
                  </div>
                </div>

                <div className="rounded-xl bg-black/25 border border-white/[0.07] px-3 py-2 min-w-[104px]">
                  <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-500">
                    <Activity className="w-3 h-3" />
                    Best Ping
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-semibold flex items-baseline gap-1 ${pingTextClass(
                      poolAnalytics.bestPing
                    )}`}
                  >
                    <span>
                      {poolAnalytics.bestPing != null
                        ? `${poolAnalytics.bestPing}ms`
                        : "N/A"}
                    </span>
                    {poolAnalytics.bestPing != null && (
                      <span className="text-[9.5px] font-sans uppercase text-zinc-500">
                        {poolAnalytics.bestPingMeasured ? "ICMP" : "API"}
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-black/25 border border-white/[0.07] px-3 py-2 min-w-[104px]">
                  <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-500">
                    <Gauge className="w-3 h-3" />
                    Avg FPS
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-semibold ${
                      fpsTone(poolAnalytics.avgFps).text
                    }`}
                  >
                    {poolAnalytics.avgFps != null
                      ? poolAnalytics.avgFps.toFixed(1)
                      : "N/A"}
                  </div>
                </div>
              </div>
            </div>

            {/* 1-Click Smart Join Hero Actions + Batch Region Scanner */}
            <div className="px-4 sm:px-5 py-3 bg-white/[0.015] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!poolAnalytics.bestServer || joiningKey != null}
                  onClick={() => {
                    const target = poolAnalytics.bestServer;
                    if (target) {
                      void executeJoin("best", loadedPlaceId, target.srv.id);
                    }
                  }}
                  className="btn-primary rounded-xl px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  {joiningKey === "best" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>Join Best Server</span>
                  {poolAnalytics.bestServer && (
                    <span className="px-1.5 py-0.5 rounded-md bg-black/25 font-mono text-[10.5px] font-medium">
                      {poolAnalytics.bestServer.qualityScore} pts
                      {poolAnalytics.bestServer.effectivePing != null
                        ? ` ${poolAnalytics.bestServer.effectivePing}ms`
                        : ""}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!poolAnalytics.smallestServer || joiningKey != null}
                  onClick={() => {
                    const target = poolAnalytics.smallestServer;
                    if (target) {
                      void executeJoin("smallest", loadedPlaceId, target.srv.id);
                    }
                  }}
                  className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium inline-flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  {joiningKey === "smallest" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Users className="w-3.5 h-3.5 text-emerald-300" />
                  )}
                  <span>Join Smallest</span>
                  {poolAnalytics.smallestServer && (
                    <span className="font-mono text-[10.5px] text-zinc-400">
                      {poolAnalytics.smallestServer.srv.playing}/
                      {poolAnalytics.smallestServer.srv.maxPlayers}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!poolAnalytics.lowestPingServer || joiningKey != null}
                  onClick={() => {
                    const target = poolAnalytics.lowestPingServer;
                    if (target) {
                      void executeJoin(
                        "lowest-ping",
                        loadedPlaceId,
                        target.srv.id
                      );
                    }
                  }}
                  className="btn-secondary rounded-xl px-3 py-2 text-xs font-medium inline-flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  {joiningKey === "lowest-ping" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Activity className="w-3.5 h-3.5 text-sky-300" />
                  )}
                  <span>Join Lowest Ping</span>
                  {poolAnalytics.lowestPingServer &&
                    poolAnalytics.lowestPingServer.effectivePing != null && (
                      <span
                        className={`font-mono text-[10.5px] ${pingTextClass(
                          poolAnalytics.lowestPingServer.effectivePing
                        )}`}
                      >
                        {poolAnalytics.lowestPingServer.effectivePing}ms{" "}
                        {poolAnalytics.lowestPingServer.isMeasuredPing
                          ? "ICMP"
                          : "API"}
                      </span>
                    )}
                </button>
              </div>

              {/* Batch Region & Ping Scanner Controls */}
              {!showPrivate && servers.length > 0 && (
                <div className="flex items-center gap-2">
                  {scanProgress.active ? (
                    <button
                      type="button"
                      onClick={() => cancelActiveScan(false)}
                      className="rounded-xl px-3.5 py-2 text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Cancel Scan ({scanProgress.done}/{scanProgress.total})
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={poolAnalytics.scannableCount === 0}
                      onClick={() => void handleBatchScan()}
                      className="accent-badge hover:brightness-110 rounded-xl px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      {poolAnalytics.scannableCount > 0 ? (
                        <>
                          Scan All Regions &amp; Ping (
                          {poolAnalytics.scannableCount})
                        </>
                      ) : (
                        <>
                          All {poolAnalytics.probedValidCount} Regions Scanned
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Live Batch Scan Progress Bar */}
            {scanProgress.active && (
              <div className="px-4 sm:px-5 py-2.5 border-t border-white/[0.06] bg-black/25 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-2 text-zinc-200 font-medium">
                    <Loader2 className="w-3.5 h-3.5 text-accent animate-spin" />
                    Scanning regions &amp; live ICMP ping (4 concurrent workers)
                  </span>
                  <span className="font-mono text-zinc-300">
                    Scanned {scanProgress.done} / {scanProgress.total} servers
                    {scanProgress.resolved > 0
                      ? ` (${scanProgress.resolved} resolved)`
                      : ""}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent-gradient transition-all duration-200"
                    style={{ width: `${Math.max(4, scanPct)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Pro Filtering, Sorting & Server Pool Panel */}
        <div className="glass-panel rounded-2xl overflow-hidden">
          {/* Toolbar Row 1: Tabs, Search Filter, Sort, API Fetch Order, View Mode */}
          <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            {/* Public vs VIP Tabs */}
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/[0.07]">
              <button
                type="button"
                onClick={() => handleSwitchMode(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  !showPrivate
                    ? "accent-tab-active"
                    : "border-transparent text-zinc-400 hover:text-white"
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Public Servers</span>
                {publicCountHint != null && loadedPlaceId > 0 && (
                  <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-md bg-black/30">
                    {publicCountHint}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleSwitchMode(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  showPrivate
                    ? "accent-tab-active"
                    : "border-transparent text-zinc-400 hover:text-white"
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>VIP / Private</span>
                {vipCountHint != null && loadedPlaceId > 0 && (
                  <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-md bg-black/30">
                    {vipCountHint}
                  </span>
                )}
              </button>
            </div>

            {/* Instant Filter, Sort, API Order & View Toggle */}
            <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
              <div className="relative min-w-[190px] max-w-[260px] flex-1">
                <Filter className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Filter Job ID, region, IP, VIP..."
                  className="obsidian-input w-full rounded-xl pl-8 pr-7 py-1.5 text-xs"
                />
                {filterText && (
                  <button
                    type="button"
                    onClick={() => setFilterText("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="Sort loaded servers"
                className="obsidian-input rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <option value="quality">Sort: Best Quality Score</option>
                <option value="ping">Sort: Lowest Ping</option>
                <option value="fps">Sort: Highest FPS</option>
                <option value="players-asc">Sort: Fewest Players</option>
                <option value="players-desc">Sort: Most Players</option>
                <option value="open-slots">Sort: Most Open Slots</option>
              </select>

              <button
                type="button"
                onClick={handleToggleApiOrder}
                title="Toggle Roblox API server-side fetch sort order (Asc vs Desc) and re-fetch"
                className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-accent" />
                <span>API: {sortAsc ? "Asc (Low Pop)" : "Desc (High Pop)"}</span>
              </button>

              <div className="inline-flex items-center p-0.5 rounded-xl bg-black/30 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setViewMode("table")}
                  title="Compact table view"
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    viewMode === "table"
                      ? "accent-tab-active"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("cards")}
                  title="Card grid view"
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    viewMode === "cards"
                      ? "accent-tab-active"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Toolbar Row 2: Quick Toggle Pills & Result Count */}
          <div className="px-4 py-2.5 border-b border-white/[0.06] bg-white/[0.015] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleExcludeFull}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                  excludeFull
                    ? "accent-badge"
                    : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white"
                }`}
              >
                Hide Full
              </button>

              <button
                type="button"
                onClick={() => setOnlyHighFps((v) => !v)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                  onlyHighFps
                    ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-200"
                    : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white"
                }`}
              >
                55+ FPS Only
              </button>

              <button
                type="button"
                onClick={() => setOnlyLowPing((v) => !v)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                  onlyLowPing
                    ? "bg-sky-500/15 border-sky-400/35 text-sky-200"
                    : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white"
                }`}
              >
                &lt; 100ms Ping
              </button>

              {!showPrivate && (
                <button
                  type="button"
                  onClick={() => setOnlyProbed((v) => !v)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                    onlyProbed
                      ? "accent-badge"
                      : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white"
                  }`}
                >
                  Probed Regions Only
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-zinc-400">
              {servers.length > 0 && (
                <span>
                  Showing{" "}
                  <strong className="text-zinc-200 font-mono">
                    {visibleServers.length}
                  </strong>{" "}
                  of{" "}
                  <strong className="text-zinc-200 font-mono">
                    {servers.length}
                  </strong>{" "}
                  loaded
                </span>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md btn-secondary text-[11px] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Toolbar Row 3: Dynamic Region Filter Pills (auto-extracted from probed regions) */}
          {regionPills.length > 0 && !showPrivate && (
            <div className="px-4 py-2 border-b border-white/[0.06] flex items-center gap-1.5 overflow-x-auto">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 shrink-0 mr-1">
                <MapPin className="w-3 h-3 text-emerald-400" />
                Regions
              </span>
              {regionPills.map((pill) => {
                const active = selectedRegion === pill.code;
                return (
                  <button
                    key={pill.code}
                    type="button"
                    onClick={() => setSelectedRegion(pill.code)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                      active
                        ? "accent-tab-active"
                        : "bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:text-white hover:border-white/[0.16]"
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span className="font-mono text-[10px] opacity-75">
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Server List Body / States */}
          {loadingServers ? (
            <div className="py-16 text-center space-y-2.5">
              <Loader2 className="w-7 h-7 mx-auto text-accent animate-spin" />
              <div className="text-xs font-medium text-zinc-300">
                Querying Roblox Games API...
              </div>
              <div className="text-[11px] text-zinc-500">
                Fetching live {showPrivate ? "VIP" : "public"} server instances and experience metadata
              </div>
            </div>
          ) : loadedPlaceId === 0 ? (
            <div className="py-16 px-6 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent flex items-center justify-center text-accent mx-auto">
                <Globe className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-white">
                  Choose an experience to browse live servers
                </div>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Search any Roblox game by name, paste a full{" "}
                  <span className="font-mono text-zinc-300">roblox.com/games/...</span>{" "}
                  URL, or pick one of your pinned favorites above.
                </p>
              </div>
              {(favorites[0] || recents[0]) && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const first = favorites[0] ?? recents[0];
                      if (first) {
                        selectPlaceAndLoad(first.placeId, {
                          name: first.name,
                          icon: first.iconUrl,
                        });
                      }
                    }}
                    className="btn-primary rounded-xl px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Load {(favorites[0] ?? recents[0]).name}
                  </button>
                </div>
              )}
            </div>
          ) : servers.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-3">
              <Globe className="w-8 h-8 mx-auto text-zinc-700" />
              <div className="text-xs text-zinc-400">
                No {showPrivate ? "VIP / private" : "public"} servers returned for Place #{loadedPlaceId}.
              </div>
              <div className="flex items-center justify-center gap-2">
                {excludeFull && !showPrivate && (
                  <button
                    type="button"
                    onClick={() => {
                      setExcludeFull(false);
                      void loadServers(loadedPlaceId, {
                        append: false,
                        noFull: false,
                      });
                    }}
                    className="btn-secondary rounded-xl px-3 py-1.5 text-xs cursor-pointer"
                  >
                    Include Full Servers
                  </button>
                )}
                {showPrivate && (
                  <button
                    type="button"
                    onClick={() => handleSwitchMode(false)}
                    className="btn-secondary rounded-xl px-3 py-1.5 text-xs cursor-pointer"
                  >
                    Switch to Public Servers
                  </button>
                )}
              </div>
            </div>
          ) : visibleServers.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-3">
              <Filter className="w-7 h-7 mx-auto text-zinc-600" />
              <div className="text-xs text-zinc-300 font-medium">
                No servers match your active filters ({servers.length} in pool).
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="btn-secondary rounded-xl px-3.5 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset All Filters
              </button>
            </div>
          ) : viewMode === "table" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.025] border-b border-white/[0.06] text-zinc-400 uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 pl-4 pr-2">Rank / Score</th>
                    <th className="py-2.5 px-2.5">Server / Job ID</th>
                    <th className="py-2.5 px-2.5">Players &amp; Slots</th>
                    <th className="py-2.5 px-2.5">Ping</th>
                    <th className="py-2.5 px-2.5">Server FPS</th>
                    <th className="py-2.5 px-2.5">Region &amp; IP</th>
                    <th className="py-2.5 pl-2 pr-4 text-right">Join</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {visibleServers.map((item, idx) => (
                    <ServerTableRow
                      key={item.srv.id}
                      item={item}
                      rankIndex={idx}
                      isTopBest={
                        bestServerId !== null && item.srv.id === bestServerId
                      }
                      requiredSlots={requiredSlots}
                      probing={probingIds.has(item.srv.id)}
                      joining={joiningKey === item.srv.id}
                      copiedKey={copiedKey}
                      onProbe={handleProbeSingle}
                      onJoin={handleJoinRow}
                      onCopyJobId={handleCopyJobId}
                      onCopyJoinCmd={handleCopyJoinCmd}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {visibleServers.map((item, idx) => (
                <ServerCardItem
                  key={item.srv.id}
                  item={item}
                  rankIndex={idx}
                  isTopBest={
                    bestServerId !== null && item.srv.id === bestServerId
                  }
                  requiredSlots={requiredSlots}
                  probing={probingIds.has(item.srv.id)}
                  joining={joiningKey === item.srv.id}
                  copiedKey={copiedKey}
                  onProbe={handleProbeSingle}
                  onJoin={handleJoinRow}
                  onCopyJobId={handleCopyJobId}
                  onCopyJoinCmd={handleCopyJoinCmd}
                />
              ))}
            </div>
          )}

          {/* Multi-Page Pool Footer (Load More + Refresh) */}
          {loadedPlaceId > 0 && (
            <div className="px-4 py-3 border-t border-white/[0.06] bg-white/[0.015] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-2">
                <span>
                  Pool:{" "}
                  <strong className="font-mono text-zinc-200">
                    {servers.length}
                  </strong>{" "}
                  / {MAX_SERVER_POOL} servers ({pagesLoaded}{" "}
                  {pagesLoaded === 1 ? "page" : "pages"})
                </span>
                {!showPrivate && poolAnalytics.probedValidCount > 0 && (
                  <>
                    <span className="h-3 w-px bg-white/10" />
                    <span className="text-emerald-300/90">
                      {poolAnalytics.probedValidCount} regions probed
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loadingServers || loadingMore}
                  onClick={() =>
                    void loadServers(loadedPlaceId, { append: false })
                  }
                  className="btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loadingServers ? "animate-spin" : ""}`}
                  />
                  Refresh
                </button>

                <button
                  type="button"
                  disabled={
                    !nextPageCursor ||
                    loadingServers ||
                    loadingMore ||
                    servers.length >= MAX_SERVER_POOL
                  }
                  onClick={() => {
                    if (nextPageCursor) {
                      void loadServers(loadedPlaceId, {
                        append: true,
                        cursor: nextPageCursor,
                      });
                    }
                  }}
                  className="btn-primary rounded-xl px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading More...
                    </>
                  ) : servers.length >= MAX_SERVER_POOL ? (
                    <>Pool Limit Reached ({MAX_SERVER_POOL})</>
                  ) : nextPageCursor ? (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      Load More Servers
                    </>
                  ) : (
                    <>End of Server List</>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);
