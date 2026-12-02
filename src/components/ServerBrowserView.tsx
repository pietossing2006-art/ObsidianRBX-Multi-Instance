import React, { useState } from "react";
import {
  Search,
  Globe,
  Play,
  Star,
  MapPin,
  RefreshCw,
  ArrowUpDown,
  Lock,
  ChevronLeft,
  ChevronRight,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type { FavoriteGame, GameSearchItem, ServerEntry, ServerPageResponse } from "../types";
import { RobloxTileSvg } from "./ObsidianIcons";

interface Props {
  placeId: string;
  onChangePlaceId: (v: string) => void;
  favorites: FavoriteGame[];
  onFavoritesChanged: (favs: FavoriteGame[]) => void;
  selectedAccountCount: number;
  onJoinServer: (placeId: number, jobId?: string, vipAccess?: string) => Promise<void>;
  onToast: (kind: "success" | "error" | "info", title: string, detail?: string) => void;
}

export const ServerBrowserView: React.FC<Props> = ({
  placeId,
  onChangePlaceId,
  favorites,
  onFavoritesChanged,
  selectedAccountCount,
  onJoinServer,
  onToast,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<GameSearchItem[]>([]);
  const [searching, setSearching] = useState(false);

  const [serverPage, setServerPage] = useState<ServerPageResponse | null>(null);
  const [loadingServers, setLoadingServers] = useState(false);
  const [sortAsc, setSortAsc] = useState(false);
  const [excludeFull, setExcludeFull] = useState(true);
  const [showPrivate, setShowPrivate] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const items = await api.searchGames(searchQuery);
      setSearchResults(items);
      if (items.length === 1 && /^\d+$/.test(searchQuery.trim())) {
        onChangePlaceId(String(items[0].placeId));
        await loadServers(items[0].placeId, null, sortAsc, excludeFull, showPrivate);
      }
    } catch (err) {
      onToast("error", "Game search failed", String(err));
    } finally {
      setSearching(false);
    }
  };

  const loadServers = async (
    pid: number,
    cursor: string | null = null,
    asc = sortAsc,
    noFull = excludeFull,
    priv = showPrivate
  ) => {
    if (!pid || pid <= 0) return;
    setLoadingServers(true);
    try {
      const page = await api.fetchServers({
        placeId: pid,
        sortAsc: asc,
        cursor,
        excludeFull: noFull,
        privateServers: priv,
      });
      setServerPage(page);
    } catch (err) {
      onToast("error", "Could not fetch servers", String(err));
    } finally {
      setLoadingServers(false);
    }
  };

  const handleResolveRegion = async (srv: ServerEntry) => {
    if (!serverPage) return;
    setResolvingId(srv.id);
    try {
      const res = await api.resolveServerRegion(serverPage.placeId, srv.id);
      setServerPage((prev) =>
        prev
          ? {
              ...prev,
              servers: prev.servers.map((s) =>
                s.id === srv.id
                  ? { ...s, ip: res.ip, region: res.region, measuredPingMs: res.pingMs }
                  : s
              ),
            }
          : prev
      );
    } catch (err) {
      onToast("error", "Region lookup failed", String(err));
    } finally {
      setResolvingId(null);
    }
  };

  const handlePinFavorite = async (pid: number) => {
    try {
      const updated = await api.addFavorite(pid);
      onFavoritesChanged(updated);
      onToast("success", "Added to Favorites", `Pinned Place #${pid}`);
    } catch (err) {
      onToast("error", "Failed to favorite game", String(err));
    }
  };

  const handleRemoveFavorite = async (pid: number) => {
    try {
      const updated = await api.removeFavorite(pid);
      onFavoritesChanged(updated);
    } catch (err) {
      onToast("error", "Failed to remove favorite", String(err));
    }
  };

  const activePlaceNum = parseInt(placeId, 10) || serverPage?.placeId || 0;
  const isFavorited = favorites.some((f) => f.placeId === activePlaceNum);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Server Browser</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Search experiences, inspect live public & VIP servers, resolve region + ICMP ping, and join instantly.
          </p>
        </div>
        <div className="text-xs px-3 py-1.5 rounded-xl bg-violet-500/12 border border-violet-400/20 text-violet-200">
          Targeting {selectedAccountCount || 1} account(s)
        </div>
      </div>

      {/* Search & Direct Place ID Bar */}
      <div className="glass-panel rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Roblox games by name or Place ID..."
                className="obsidian-input w-full rounded-xl pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="btn-secondary rounded-xl px-4 py-2 text-xs font-medium"
            >
              {searching ? "Searching..." : "Search"}
            </button>
          </form>

          <div className="flex gap-2">
            <input
              value={placeId}
              onChange={(e) => onChangePlaceId(e.target.value)}
              placeholder="Direct Place ID (e.g. 2753915549)"
              className="obsidian-input flex-1 rounded-xl px-3.5 py-2 text-xs font-mono"
            />
            <button
              onClick={() => loadServers(parseInt(placeId, 10))}
              disabled={loadingServers || !parseInt(placeId, 10)}
              className="btn-primary rounded-xl px-4 py-2 text-xs font-medium flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingServers ? "animate-spin" : ""}`} />
              Load Servers
            </button>
          </div>
        </div>

        {/* Search Results Strip */}
        {searchResults.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5 pt-2 border-t border-white/[0.06]">
            {searchResults.slice(0, 9).map((g) => (
              <button
                key={g.placeId}
                onClick={() => {
                  onChangePlaceId(String(g.placeId));
                  loadServers(g.placeId);
                }}
                className="glass-card rounded-xl p-2.5 flex items-center gap-2.5 text-left"
              >
                {g.iconUrl ? (
                  <img src={g.iconUrl} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-violet-500/15 flex items-center justify-center text-violet-300 shrink-0">
                    <RobloxTileSvg className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-white truncate">{g.name}</div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    {g.playerCount != null ? `${g.playerCount.toLocaleString()} playing • ` : ""}
                    <span className="font-mono">{g.placeId}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Favorites Strip */}
      {favorites.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 shrink-0 mr-1">
            Favorites:
          </span>
          {favorites.map((f) => (
            <div
              key={f.placeId}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] shrink-0"
            >
              <button
                onClick={() => {
                  onChangePlaceId(String(f.placeId));
                  loadServers(f.placeId);
                }}
                className="text-xs text-zinc-200 hover:text-white font-medium flex items-center gap-1.5"
              >
                <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                {f.name}
              </button>
              <button
                onClick={() => handleRemoveFavorite(f.placeId)}
                className="text-zinc-500 hover:text-rose-400"
                title="Remove favorite"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Server List Controls & Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {serverPage?.gameIcon && (
              <img src={serverPage.gameIcon} alt="" className="w-8 h-8 rounded-lg object-cover" />
            )}
            <div>
              <div className="text-sm font-semibold text-white">
                {serverPage?.gameName || "Select a game or enter a Place ID"}
              </div>
              {serverPage && (
                <div className="text-[11px] text-zinc-500 font-mono">
                  Place {serverPage.placeId} • {serverPage.servers.length} servers loaded
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activePlaceNum > 0 && (
              <button
                onClick={() =>
                  isFavorited
                    ? handleRemoveFavorite(activePlaceNum)
                    : handlePinFavorite(activePlaceNum)
                }
                className="btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1.5"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    isFavorited ? "text-amber-400 fill-amber-400" : "text-zinc-400"
                  }`}
                />
                {isFavorited ? "Pinned" : "Pin Favorite"}
              </button>
            )}

            <button
              onClick={() => {
                const next = !showPrivate;
                setShowPrivate(next);
                if (activePlaceNum > 0) loadServers(activePlaceNum, null, sortAsc, excludeFull, next);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs border flex items-center gap-1.5 ${
                showPrivate
                  ? "bg-violet-500/20 text-violet-200 border-violet-400/35"
                  : "btn-secondary"
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              {showPrivate ? "VIP Servers" : "Public Servers"}
            </button>

            <button
              onClick={() => {
                const next = !sortAsc;
                setSortAsc(next);
                if (activePlaceNum > 0) loadServers(activePlaceNum, null, next, excludeFull, showPrivate);
              }}
              className="btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              {sortAsc ? "Lowest Pop First" : "Highest Pop First"}
            </button>

            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-400 px-2">
              <input
                type="checkbox"
                checked={excludeFull}
                onChange={(e) => {
                  const next = e.target.checked;
                  setExcludeFull(next);
                  if (activePlaceNum > 0) loadServers(activePlaceNum, null, sortAsc, next, showPrivate);
                }}
                className="accent-violet-500"
              />
              Hide Full
            </label>
          </div>
        </div>

        {!serverPage || serverPage.servers.length === 0 ? (
          <div className="py-14 text-center text-xs text-zinc-500">
            <Globe className="w-8 h-8 mx-auto mb-2 text-zinc-700" />
            {loadingServers
              ? "Querying Roblox Games API..."
              : "No servers loaded yet — search a game or enter a Place ID above."}
          </div>
        ) : (
          <>
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.025] border-b border-white/[0.06] text-zinc-400 uppercase text-[10.5px] tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Server / Job ID</th>
                  <th className="py-2.5 px-3">Players</th>
                  <th className="py-2.5 px-3">Roblox Ping / FPS</th>
                  <th className="py-2.5 px-3">Region & Live ICMP</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {serverPage.servers.map((srv) => {
                  const fillPct = srv.maxPlayers
                    ? Math.min(100, Math.round((srv.playing / srv.maxPlayers) * 100))
                    : 0;
                  return (
                    <tr key={srv.id} className="hover:bg-white/[0.025]">
                      <td className="py-2.5 px-4">
                        <div className="font-mono text-[11px] text-zinc-200">
                          {srv.isVip && srv.vipName ? `${srv.vipName} • ` : ""}
                          {srv.id}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-zinc-200 w-12">
                            {srv.playing}/{srv.maxPlayers}
                          </span>
                          <div className="w-20 h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-violet-500 to-indigo-400"
                              style={{ width: `${fillPct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-zinc-400">
                        {srv.ping != null ? `${srv.ping}ms` : "—"} •{" "}
                        {srv.fps != null ? `${srv.fps.toFixed(1)} fps` : "—"}
                      </td>
                      <td className="py-2.5 px-3">
                        {srv.region ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-300">
                            <MapPin className="w-3 h-3" />
                            {srv.region}
                            {srv.measuredPingMs != null && (
                              <span className="font-mono text-[11px] text-zinc-400">
                                ({srv.measuredPingMs}ms)
                              </span>
                            )}
                          </span>
                        ) : (
                          <button
                            onClick={() => handleResolveRegion(srv)}
                            disabled={resolvingId === srv.id || srv.isVip}
                            className="text-[11px] text-violet-300 hover:text-violet-200 disabled:opacity-40"
                          >
                            {resolvingId === srv.id ? "Probing..." : "Check Region & Ping"}
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          onClick={() =>
                            onJoinServer(
                              serverPage.placeId,
                              srv.isVip ? undefined : srv.id,
                              srv.accessCode ?? undefined
                            )
                          }
                          className="btn-primary rounded-lg px-3 py-1 text-[11px] font-medium inline-flex items-center gap-1"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          Join
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Pagination */}
            <div className="px-4 py-3 border-t border-white/[0.06] flex items-center justify-between">
              <button
                disabled={!serverPage.previousPageCursor || loadingServers}
                onClick={() => loadServers(serverPage.placeId, serverPage.previousPageCursor)}
                className="btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous
              </button>
              <button
                disabled={!serverPage.nextPageCursor || loadingServers}
                onClick={() => loadServers(serverPage.placeId, serverPage.nextPageCursor)}
                className="btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1 disabled:opacity-40"
              >
                Next Page
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
