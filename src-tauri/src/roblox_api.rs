use crate::models::{GameSearchItem, ServerEntry, ServerPageResponse, UserPresence};
use anyhow::{anyhow, bail, Context, Result};
use regex::Regex;
use reqwest::{header, Client};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const GAME_DETAILS_TTL: Duration = Duration::from_secs(15 * 60);
const THUMBNAIL_TTL: Duration = Duration::from_secs(30 * 60);
const USERNAME_TTL: Duration = Duration::from_secs(10 * 60);
const IP_REGION_TTL: Duration = Duration::from_secs(60 * 60);
const SERVER_REGION_TTL: Duration = Duration::from_secs(2 * 60);

const MAX_GAME_DETAILS_CACHE: usize = 512;
const MAX_THUMBNAIL_CACHE: usize = 1024;
const MAX_USERNAME_CACHE: usize = 256;
const MAX_IP_REGION_CACHE: usize = 512;
const MAX_SERVER_REGION_CACHE: usize = 256;

fn games_path_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"/games/(\d+)").unwrap())
}

fn vip_access_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"Roblox\.GameLauncher\.joinPrivateGame\(\d+,\s*'([0-9a-fA-F\-]{36})'").unwrap()
    })
}

#[derive(Default)]
struct ApiCache {
    game_details: HashMap<i64, (Instant, (String, Option<i64>, Option<String>))>,
    game_icons: HashMap<i64, (Instant, String)>,
    avatar_headshots: HashMap<i64, (Instant, String)>,
    username_ids: HashMap<String, (Instant, (i64, String))>,
    ip_regions: HashMap<String, (Instant, String)>,
    server_regions: HashMap<(i64, String), (Instant, (Option<String>, String, Option<u32>))>,
}

fn evict_if_needed<K: Eq + Hash + Clone, V>(
    map: &mut HashMap<K, (Instant, V)>,
    max_entries: usize,
    ttl: Duration,
) {
    if map.len() < max_entries {
        return;
    }
    map.retain(|_, (ts, _)| ts.elapsed() < ttl);
    if map.len() >= max_entries {
        let mut entries: Vec<(Instant, K)> =
            map.iter().map(|(k, (ts, _))| (*ts, k.clone())).collect();
        entries.sort_by_key(|(ts, _)| *ts);
        let drop_count = (entries.len() / 2).max(1);
        for (_, k) in entries.into_iter().take(drop_count) {
            map.remove(&k);
        }
    }
}

fn dedup_i64(ids: &[i64]) -> Vec<i64> {
    let mut seen = HashSet::with_capacity(ids.len());
    let mut out = Vec::with_capacity(ids.len());
    for &id in ids {
        if id > 0 && seen.insert(id) {
            out.push(id);
        }
    }
    out
}

#[derive(Clone)]
pub struct RobloxClient {
    http: Client,
    cache: Arc<RwLock<ApiCache>>,
}

#[derive(Debug, Clone)]
pub struct AuthenticatedProfile {
    pub user_id: i64,
    pub username: String,
    pub display_name: String,
    pub robux: Option<i64>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedVipTarget {
    pub place_id: i64,
    pub job_id: Option<String>,
    pub access_code: Option<String>,
    pub link_code: Option<String>,
    pub is_vip: bool,
}

impl RobloxClient {
    pub fn new() -> Result<Self> {
        let http = Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(12)
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .tcp_nodelay(true)
            .gzip(true)
            .deflate(true)
            .build()
            .context("Failed to initialize HTTP client")?;
        Ok(Self {
            http,
            cache: Arc::new(RwLock::new(ApiCache::default())),
        })
    }

    fn cookie_header(cookie: &str) -> String {
        let clean = cookie.trim().trim_start_matches(".ROBLOSECURITY=");
        format!(".ROBLOSECURITY={clean}")
    }

    /// Validate a `.ROBLOSECURITY` cookie and fetch UserID, Username, DisplayName, Robux, and Headshot.
    pub async fn validate_cookie(&self, cookie: &str) -> Result<AuthenticatedProfile> {
        self.validate_cookie_profile(cookie, true).await
    }

    /// Validate cookie + Robux balance without firing an individual 1-user headshot request
    /// (used by batch health checks & bulk imports that batch-fetch avatars in one request).
    pub async fn validate_cookie_without_avatar(&self, cookie: &str) -> Result<AuthenticatedProfile> {
        self.validate_cookie_profile(cookie, false).await
    }

    async fn validate_cookie_profile(
        &self,
        cookie: &str,
        include_avatar: bool,
    ) -> Result<AuthenticatedProfile> {
        let resp = self
            .http
            .get("https://users.roblox.com/v1/users/authenticated")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .send()
            .await
            .context("Network error reaching Roblox users API")?;

        if !resp.status().is_success() {
            bail!(
                "Invalid or expired Roblox cookie (HTTP {})",
                resp.status().as_u16()
            );
        }

        let v: Value = resp.json().await.context("Invalid JSON from Roblox auth")?;
        let user_id = v["id"]
            .as_i64()
            .ok_or_else(|| anyhow!("Missing user id in Roblox response"))?;
        let username = v["name"]
            .as_str()
            .ok_or_else(|| anyhow!("Missing username in Roblox response"))?
            .to_string();
        let display_name = v["displayName"]
            .as_str()
            .unwrap_or(&username)
            .to_string();

        let (robux, avatar_url) = if include_avatar {
            let uid_slice = [user_id];
            let (robux_res, avatar_map) = tokio::join!(
                self.get_robux_balance(cookie, user_id),
                self.get_avatar_headshots(&uid_slice)
            );
            (
                robux_res.ok(),
                avatar_map.ok().and_then(|mut m| m.remove(&user_id)),
            )
        } else {
            let robux_res = self.get_robux_balance(cookie, user_id).await;
            let cached_avatar = self
                .cache
                .read()
                .ok()
                .and_then(|c| {
                    c.avatar_headshots
                        .get(&user_id)
                        .filter(|(ts, _)| ts.elapsed() < THUMBNAIL_TTL)
                        .map(|(_, u)| u.clone())
                });
            (robux_res.ok(), cached_avatar)
        };

        Ok(AuthenticatedProfile {
            user_id,
            username,
            display_name,
            robux,
            avatar_url,
        })
    }

    pub async fn get_robux_balance(&self, cookie: &str, user_id: i64) -> Result<i64> {
        let url = format!("https://economy.roblox.com/v1/users/{user_id}/currency");
        let resp = self
            .http
            .get(&url)
            .header(header::COOKIE, Self::cookie_header(cookie))
            .send()
            .await?;
        if !resp.status().is_success() {
            bail!("Currency API HTTP {}", resp.status().as_u16());
        }
        let v: Value = resp.json().await?;
        v["robux"]
            .as_i64()
            .ok_or_else(|| anyhow!("Missing robux field"))
    }

    /// Retrieve a fresh `x-csrf-token` by probing `auth.roblox.com/v1/authentication-ticket/`.
    pub async fn get_csrf_token(&self, cookie: &str) -> Result<String> {
        let resp = self
            .http
            .post("https://auth.roblox.com/v1/authentication-ticket/")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header(header::REFERER, "https://www.roblox.com/")
            .header(header::CONTENT_LENGTH, "0")
            .send()
            .await
            .context("Failed to reach auth.roblox.com for CSRF token")?;

        if let Some(tok) = resp.headers().get("x-csrf-token") {
            if let Ok(s) = tok.to_str() {
                if !s.is_empty() {
                    return Ok(s.to_string());
                }
            }
        }
        bail!(
            "Account session expired or rejected (HTTP {}) — re-add cookie or sign in again",
            resp.status().as_u16()
        )
    }

    /// Retrieve a one-time `rbx-authentication-ticket` for launching `RobloxPlayerBeta.exe`.
    pub async fn get_auth_ticket(&self, cookie: &str) -> Result<(String, String)> {
        let csrf = self.get_csrf_token(cookie).await?;
        let resp = self
            .http
            .post("https://auth.roblox.com/v1/authentication-ticket/")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", &csrf)
            .header(header::REFERER, "https://www.roblox.com/")
            .header(header::CONTENT_TYPE, "application/json")
            .body("{}")
            .send()
            .await
            .context("Failed to request Roblox authentication ticket")?;

        if let Some(ticket) = resp.headers().get("rbx-authentication-ticket") {
            let t = ticket.to_str()?.to_string();
            if !t.is_empty() {
                return Ok((t, csrf));
            }
        }

        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        bail!("Failed to obtain auth ticket (HTTP {status}): {body}")
    }

    /// Resolve a Roblox `/share?code=...` or `?privateServerLinkCode=...` URL to placeId + accessCode/jobId.
    pub async fn resolve_vip_or_share_link(
        &self,
        cookie: &str,
        csrf: &str,
        raw_link: &str,
        fallback_place_id: Option<i64>,
    ) -> Result<ResolvedVipTarget> {
        let parsed = url::Url::parse(raw_link.trim())
            .with_context(|| format!("Invalid Roblox server link: `{raw_link}`"))?;
        let mut params: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
        let mut place_id = fallback_place_id.unwrap_or(0);

        // Extract /games/<placeId> from path if present
        if let Some(cap) = games_path_regex().captures(parsed.path()) {
            if let Ok(pid) = cap[1].parse::<i64>() {
                place_id = pid;
            }
        }

        // Resolve modern `/share?code=...&type=Server` links via apis.roblox.com
        if parsed.path().contains("/share") {
            if let Some(code) = params.get("code").cloned() {
                let link_type = params
                    .get("type")
                    .cloned()
                    .unwrap_or_else(|| "Server".to_string());
                let resp = self
                    .http
                    .post("https://apis.roblox.com/sharelinks/v1/resolve-link")
                    .header(
                        header::COOKIE,
                        format!(
                            "{}; RBXEventTrackerV2=rbxid=0&browserid=1",
                            Self::cookie_header(cookie)
                        ),
                    )
                    .header("x-csrf-token", csrf)
                    .json(&json!({ "linkId": code, "linkType": link_type }))
                    .send()
                    .await?;

                if resp.status().is_success() {
                    let v: Value = resp.json().await.unwrap_or(Value::Null);
                    if v["privateServerInviteData"]["status"].as_str() == Some("Valid") {
                        if let Some(pid) = v["privateServerInviteData"]["placeId"].as_i64() {
                            place_id = pid;
                        }
                        if let Some(lc) = v["privateServerInviteData"]["linkCode"].as_str() {
                            params.insert("privateServerLinkCode".to_string(), lc.to_string());
                        }
                    } else if v["experienceInviteData"]["status"].as_str() == Some("Valid") {
                        let pid = v["experienceInviteData"]["placeId"]
                            .as_i64()
                            .unwrap_or(place_id);
                        let inst = v["experienceInviteData"]["instanceId"]
                            .as_str()
                            .map(String::from);
                        return Ok(ResolvedVipTarget {
                            place_id: pid,
                            job_id: inst,
                            access_code: None,
                            link_code: None,
                            is_vip: false,
                        });
                    }
                }
            }
        }

        if let Some(link_code) = params.get("privateServerLinkCode").cloned() {
            if place_id <= 0 {
                bail!("Could not determine Place ID from private server link");
            }
            let page_url =
                format!("https://www.roblox.com/games/{place_id}?privateServerLinkCode={link_code}");
            let html = self
                .http
                .get(&page_url)
                .header(header::COOKIE, Self::cookie_header(cookie))
                .header("x-csrf-token", csrf)
                .header(header::REFERER, raw_link)
                .send()
                .await?
                .text()
                .await
                .unwrap_or_default();

            let access_code = vip_access_regex()
                .captures(&html)
                .map(|c| c[1].to_string());
            if access_code.is_none() {
                bail!("Could not resolve VIP server access code (check link validity and private server privacy)");
            }
            return Ok(ResolvedVipTarget {
                place_id,
                job_id: None,
                access_code,
                link_code: Some(link_code),
                is_vip: true,
            });
        }

        if place_id > 0 {
            return Ok(ResolvedVipTarget {
                place_id,
                job_id: None,
                access_code: None,
                link_code: None,
                is_vip: false,
            });
        }
        bail!("Unsupported or invalid Roblox game/VIP link")
    }

    /// Build the exact `roblox-player:` launch protocol URI.
    pub fn build_launch_uri(
        ticket: &str,
        browser_tracker_id: &str,
        place_id: i64,
        job_id: Option<&str>,
        vip_access: Option<(&str, &str)>,
        follow_user_id: Option<i64>,
    ) -> String {
        let launch_time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();

        let launcher_url = if let Some(target_uid) = follow_user_id {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestFollowUser&userId={target_uid}"
            )
        } else if let Some((access_code, link_code)) = vip_access {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestPrivateGame&placeId={place_id}&accessCode={access_code}&linkCode={link_code}"
            )
        } else if let Some(jid) = job_id.filter(|s| !s.trim().is_empty()) {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGameJob&browserTrackerId={browser_tracker_id}&placeId={place_id}&gameId={jid}&isPlayTogetherGame=false"
            )
        } else {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGame&browserTrackerId={browser_tracker_id}&placeId={place_id}&isPlayTogetherGame=false"
            )
        };

        let encoded = urlencoding::encode(&launcher_url);
        format!(
            "roblox-player:1+launchmode:play+gameinfo:{ticket}+launchtime:{launch_time}+placelauncherurl:{encoded}+browsertrackerid:{browser_tracker_id}+robloxLocale:en_us+gameLocale:en_us+channel:+LaunchExp:InApp"
        )
    }

    /// Resolve a Roblox username to its numeric UserID (TTL-cached).
    pub async fn resolve_username_to_id(&self, username: &str) -> Result<(i64, String)> {
        let trimmed = username.trim();
        let cache_key = trimmed.to_ascii_lowercase();
        if let Ok(guard) = self.cache.read() {
            if let Some((ts, cached)) = guard.username_ids.get(&cache_key) {
                if ts.elapsed() < USERNAME_TTL {
                    return Ok(cached.clone());
                }
            }
        }

        let resp = self
            .http
            .post("https://users.roblox.com/v1/usernames/users")
            .json(&json!({
                "usernames": [trimmed],
                "excludeBannedUsers": false
            }))
            .send()
            .await?;

        if !resp.status().is_success() {
            bail!("Username lookup failed (HTTP {})", resp.status().as_u16());
        }
        let v: Value = resp.json().await?;
        let first = v["data"]
            .as_array()
            .and_then(|a| a.first())
            .ok_or_else(|| anyhow!("Roblox user `{username}` not found"))?;
        let id = first["id"]
            .as_i64()
            .ok_or_else(|| anyhow!("Missing user id"))?;
        let name = first["name"].as_str().unwrap_or(trimmed).to_string();

        if let Ok(mut guard) = self.cache.write() {
            evict_if_needed(&mut guard.username_ids, MAX_USERNAME_CACHE, USERNAME_TTL);
            guard
                .username_ids
                .insert(cache_key, (Instant::now(), (id, name.clone())));
        }
        Ok((id, name))
    }

    async fn fetch_presence_chunk(
        &self,
        cookie: Option<&str>,
        chunk: &[i64],
    ) -> Result<Vec<UserPresence>> {
        let mut req = self
            .http
            .post("https://presence.roblox.com/v1/presence/users")
            .json(&json!({ "userIds": chunk }));
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, Self::cookie_header(c));
        }
        let resp = req.send().await?;
        if !resp.status().is_success() {
            return Ok(Vec::new());
        }
        let v: Value = resp.json().await.unwrap_or(Value::Null);
        let mut out = Vec::new();
        if let Some(arr) = v["userPresences"].as_array() {
            out.reserve(arr.len());
            for item in arr {
                if let Some(uid) = item["userId"].as_i64() {
                    out.push(UserPresence {
                        user_id: uid,
                        presence_type: item["userPresenceType"].as_u64().unwrap_or(0) as u8,
                        last_location: item["lastLocation"].as_str().map(String::from),
                        place_id: item["placeId"].as_i64(),
                        root_place_id: item["rootPlaceId"].as_i64(),
                        game_id: item["gameId"].as_str().map(String::from),
                        universe_id: item["universeId"].as_i64(),
                        last_online: item["lastOnline"].as_str().map(String::from),
                    });
                }
            }
        }
        Ok(out)
    }

    /// Batch-fetch live online/in-game presence for arbitrary UserID counts (deduplicated, bounded parallel chunks).
    pub async fn get_presence_batch(
        &self,
        cookie: Option<&str>,
        user_ids: &[i64],
    ) -> Result<Vec<UserPresence>> {
        let unique = dedup_i64(user_ids);
        if unique.is_empty() {
            return Ok(Vec::new());
        }
        if unique.len() <= 50 {
            return self.fetch_presence_chunk(cookie, &unique).await;
        }

        let semaphore = Arc::new(tokio::sync::Semaphore::new(4));
        let cookie_owned = cookie.map(String::from);
        let mut handles = Vec::new();
        for chunk in unique.chunks(50) {
            let client = self.clone();
            let sem = Arc::clone(&semaphore);
            let chunk_vec = chunk.to_vec();
            let ck = cookie_owned.clone();
            handles.push(tokio::spawn(async move {
                let _permit = sem.acquire_owned().await.ok()?;
                client
                    .fetch_presence_chunk(ck.as_deref(), &chunk_vec)
                    .await
                    .ok()
            }));
        }

        let mut all = Vec::with_capacity(unique.len());
        for h in handles {
            if let Ok(Some(part)) = h.await {
                all.extend(part);
            }
        }
        Ok(all)
    }

    async fn fetch_avatar_headshot_chunk(&self, chunk: &[i64]) -> Result<Vec<(i64, String)>> {
        let payload: Vec<Value> = chunk
            .iter()
            .map(|&uid| {
                json!({
                    "requestId": format!("{uid}:AvatarHeadShot:150x150:png:regular"),
                    "type": "AvatarHeadShot",
                    "targetId": uid,
                    "size": "150x150",
                    "format": "Png",
                    "isCircular": true
                })
            })
            .collect();

        let resp = self
            .http
            .post("https://thumbnails.roblox.com/v1/batch")
            .json(&payload)
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(Vec::new());
        }
        let v: Value = resp.json().await.unwrap_or(Value::Null);
        let mut out = Vec::new();
        if let Some(arr) = v["data"].as_array() {
            for item in arr {
                if item["state"].as_str() == Some("Completed") {
                    if let (Some(tid), Some(url)) =
                        (item["targetId"].as_i64(), item["imageUrl"].as_str())
                    {
                        if !url.is_empty() {
                            out.push((tid, url.to_string()));
                        }
                    }
                }
            }
        }
        Ok(out)
    }

    /// Batch-fetch circular 150x150 avatar headshots from `thumbnails.roblox.com/v1/batch` (TTL-cached).
    pub async fn get_avatar_headshots(&self, user_ids: &[i64]) -> Result<HashMap<i64, String>> {
        let unique = dedup_i64(user_ids);
        let mut map = HashMap::with_capacity(unique.len());
        if unique.is_empty() {
            return Ok(map);
        }

        let mut missing = Vec::new();
        if let Ok(guard) = self.cache.read() {
            for uid in unique {
                if let Some((ts, url)) = guard.avatar_headshots.get(&uid) {
                    if ts.elapsed() < THUMBNAIL_TTL {
                        map.insert(uid, url.clone());
                        continue;
                    }
                }
                missing.push(uid);
            }
        } else {
            missing = unique;
        }

        if missing.is_empty() {
            return Ok(map);
        }

        let mut fetched: Vec<(i64, String)> = Vec::new();
        if missing.len() <= 100 {
            fetched.extend(self.fetch_avatar_headshot_chunk(&missing).await?);
        } else {
            let semaphore = Arc::new(tokio::sync::Semaphore::new(4));
            let mut handles = Vec::new();
            for chunk in missing.chunks(100) {
                let client = self.clone();
                let sem = Arc::clone(&semaphore);
                let chunk_vec = chunk.to_vec();
                handles.push(tokio::spawn(async move {
                    let _permit = sem.acquire_owned().await.ok()?;
                    client.fetch_avatar_headshot_chunk(&chunk_vec).await.ok()
                }));
            }
            for h in handles {
                if let Ok(Some(part)) = h.await {
                    fetched.extend(part);
                }
            }
        }

        if !fetched.is_empty() {
            if let Ok(mut guard) = self.cache.write() {
                evict_if_needed(
                    &mut guard.avatar_headshots,
                    MAX_THUMBNAIL_CACHE,
                    THUMBNAIL_TTL,
                );
                let now = Instant::now();
                for (uid, url) in &fetched {
                    guard.avatar_headshots.insert(*uid, (now, url.clone()));
                }
            }
            for (uid, url) in fetched {
                map.insert(uid, url);
            }
        }
        Ok(map)
    }

    /// Fetch game metadata (name, universeId) and icon URL for a Place ID (TTL-cached & parallelized).
    pub async fn get_game_details(
        &self,
        cookie: Option<&str>,
        place_id: i64,
    ) -> Result<(String, Option<i64>, Option<String>)> {
        if let Ok(guard) = self.cache.read() {
            if let Some((ts, cached)) = guard.game_details.get(&place_id) {
                if ts.elapsed() < GAME_DETAILS_TTL {
                    return Ok(cached.clone());
                }
            }
        }

        let fallback_name = format!("Place #{place_id}");
        let mut name = fallback_name.clone();
        let mut universe_id: Option<i64> = None;

        // First try universe lookup (works unauthenticated!)
        if let Ok(resp) = self
            .http
            .get(format!(
                "https://apis.roblox.com/universes/v1/places/{place_id}/universe"
            ))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(v) = resp.json::<Value>().await {
                    universe_id = v["universeId"].as_i64();
                }
            }
        }

        let icon_url = if let Some(uid) = universe_id {
            let game_url = format!("https://games.roblox.com/v1/games?universeIds={uid}");
            let uid_slice = [uid];
            let (game_resp, icon_map) =
                tokio::join!(self.http.get(&game_url).send(), self.get_game_icons(&uid_slice));
            if let Ok(resp) = game_resp {
                if resp.status().is_success() {
                    if let Ok(v) = resp.json::<Value>().await {
                        if let Some(g) = v["data"].as_array().and_then(|a| a.first()) {
                            if let Some(n) = g["name"].as_str() {
                                name = n.to_string();
                            }
                        }
                    }
                }
            }
            icon_map.ok().and_then(|mut m| m.remove(&uid))
        } else if let Some(c) = cookie {
            if let Ok(resp) = self
                .http
                .get(format!(
                    "https://games.roblox.com/v1/games/multiget-place-details?placeIds={place_id}"
                ))
                .header(header::COOKIE, Self::cookie_header(c))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(v) = resp.json::<Value>().await {
                        if let Some(g) = v.as_array().and_then(|a| a.first()) {
                            if let Some(n) = g["name"].as_str() {
                                name = n.to_string();
                            }
                            universe_id = g["universeId"].as_i64();
                        }
                    }
                }
            }
            if let Some(uid) = universe_id {
                self.get_game_icons(&[uid])
                    .await
                    .ok()
                    .and_then(|mut m| m.remove(&uid))
            } else {
                None
            }
        } else {
            None
        };

        let result = (name, universe_id, icon_url);
        // Only cache resolved results so transient network hiccups aren't pinned in cache.
        if result.1.is_some() || result.0 != fallback_name {
            if let Ok(mut guard) = self.cache.write() {
                evict_if_needed(
                    &mut guard.game_details,
                    MAX_GAME_DETAILS_CACHE,
                    GAME_DETAILS_TTL,
                );
                guard
                    .game_details
                    .insert(place_id, (Instant::now(), result.clone()));
            }
        }
        Ok(result)
    }

    pub async fn get_game_icons(&self, universe_ids: &[i64]) -> Result<HashMap<i64, String>> {
        let unique = dedup_i64(universe_ids);
        let mut map = HashMap::with_capacity(unique.len());
        if unique.is_empty() {
            return Ok(map);
        }

        let mut missing = Vec::new();
        if let Ok(guard) = self.cache.read() {
            for uid in unique {
                if let Some((ts, url)) = guard.game_icons.get(&uid) {
                    if ts.elapsed() < THUMBNAIL_TTL {
                        map.insert(uid, url.clone());
                        continue;
                    }
                }
                missing.push(uid);
            }
        } else {
            missing = unique;
        }

        if missing.is_empty() {
            return Ok(map);
        }

        let mut fetched: Vec<(i64, String)> = Vec::new();
        for chunk in missing.chunks(100) {
            let ids: Vec<String> = chunk.iter().map(|i| i.to_string()).collect();
            let url = format!(
                "https://thumbnails.roblox.com/v1/games/icons?universeIds={}&size=256x256&format=Png&isCircular=false",
                ids.join(",")
            );
            let resp = self.http.get(&url).send().await?;
            if resp.status().is_success() {
                let v: Value = resp.json().await.unwrap_or(Value::Null);
                if let Some(arr) = v["data"].as_array() {
                    for item in arr {
                        if let (Some(tid), Some(u)) =
                            (item["targetId"].as_i64(), item["imageUrl"].as_str())
                        {
                            if !u.is_empty() {
                                fetched.push((tid, u.to_string()));
                            }
                        }
                    }
                }
            }
        }

        if !fetched.is_empty() {
            if let Ok(mut guard) = self.cache.write() {
                evict_if_needed(&mut guard.game_icons, MAX_THUMBNAIL_CACHE, THUMBNAIL_TTL);
                let now = Instant::now();
                for (tid, url) in &fetched {
                    guard.game_icons.insert(*tid, (now, url.clone()));
                }
            }
            for (tid, url) in fetched {
                map.insert(tid, url);
            }
        }
        Ok(map)
    }

    /// Search Roblox games by keyword or numeric Place ID.
    pub async fn search_games(
        &self,
        cookie: Option<&str>,
        query: &str,
    ) -> Result<Vec<GameSearchItem>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }

        if let Ok(place_id) = trimmed.parse::<i64>() {
            let (name, universe_id, icon_url) = self.get_game_details(cookie, place_id).await?;
            return Ok(vec![GameSearchItem {
                place_id,
                universe_id,
                name,
                creator_name: None,
                player_count: None,
                icon_url,
            }]);
        }

        let session_id = uuid::Uuid::new_v4().to_string();
        let url = format!(
            "https://apis.roblox.com/search-api/omni-search?searchQuery={}&sessionId={session_id}&pageType=all",
            urlencoding::encode(trimmed)
        );
        let resp = self.http.get(&url).send().await?;
        if !resp.status().is_success() {
            bail!("Game search failed (HTTP {})", resp.status().as_u16());
        }
        let v: Value = resp.json().await?;
        let mut items = Vec::new();
        let mut universe_ids = Vec::new();

        if let Some(groups) = v["searchResults"].as_array() {
            for group in groups {
                if let Some(contents) = group["contents"].as_array() {
                    for g in contents {
                        if let Some(place_id) = g["rootPlaceId"].as_i64() {
                            let uid = g["universeId"].as_i64();
                            if let Some(u) = uid {
                                universe_ids.push(u);
                            }
                            items.push(GameSearchItem {
                                place_id,
                                universe_id: uid,
                                name: g["name"].as_str().unwrap_or("Unknown").to_string(),
                                creator_name: g["creatorName"].as_str().map(String::from),
                                player_count: g["playerCount"].as_i64(),
                                icon_url: None,
                            });
                            if items.len() >= 18 {
                                break;
                            }
                        }
                    }
                }
                if items.len() >= 18 {
                    break;
                }
            }
        }

        if let Ok(icons) = self.get_game_icons(&universe_ids).await {
            for item in &mut items {
                if let Some(uid) = item.universe_id {
                    item.icon_url = icons.get(&uid).cloned();
                }
            }
        }
        Ok(items)
    }

    /// Internal server-page fetch without redundant game-details metadata lookups.
    async fn fetch_servers_page_raw(
        &self,
        cookie: Option<&str>,
        place_id: i64,
        sort_asc: bool,
        cursor: Option<&str>,
        exclude_full: bool,
        private_servers: bool,
    ) -> Result<(Vec<ServerEntry>, Option<String>, Option<String>)> {
        let sort = if sort_asc { "Asc" } else { "Desc" };
        let mut url = if private_servers {
            format!(
                "https://games.roblox.com/v1/games/{place_id}/private-servers?sortOrder={sort}&limit=25"
            )
        } else {
            format!(
                "https://games.roblox.com/v1/games/{place_id}/servers/Public?sortOrder={sort}&limit=50&excludeFullGames={exclude_full}"
            )
        };
        if let Some(cur) = cursor.filter(|c| !c.is_empty()) {
            url.push_str(&format!("&cursor={}", urlencoding::encode(cur)));
        }

        let mut req = self.http.get(&url);
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, Self::cookie_header(c));
        }

        let resp = req.send().await.context("Failed to fetch Roblox servers")?;
        if !resp.status().is_success() {
            bail!(
                "Roblox server list error (HTTP {})",
                resp.status().as_u16()
            );
        }
        let v: Value = resp.json().await?;
        let mut servers = Vec::new();

        if let Some(arr) = v["data"].as_array() {
            servers.reserve(arr.len());
            for s in arr {
                if private_servers {
                    let id = s["vipServerId"]
                        .as_i64()
                        .map(|n| n.to_string())
                        .or_else(|| s["id"].as_str().map(String::from))
                        .unwrap_or_default();
                    servers.push(ServerEntry {
                        id,
                        max_players: s["maxPlayers"].as_u64().unwrap_or(0) as u32,
                        playing: s["playing"].as_u64().unwrap_or(0) as u32,
                        fps: s["fps"].as_f64(),
                        ping: s["ping"].as_i64(),
                        player_tokens: Vec::new(),
                        region: None,
                        ip: None,
                        measured_ping_ms: None,
                        is_vip: true,
                        vip_name: s["name"].as_str().map(String::from),
                        access_code: s["accessCode"].as_str().map(String::from),
                    });
                } else if let Some(id) = s["id"].as_str() {
                    let tokens = s["playerTokens"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .filter_map(|t| t.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default();
                    servers.push(ServerEntry {
                        id: id.to_string(),
                        max_players: s["maxPlayers"].as_u64().unwrap_or(0) as u32,
                        playing: s["playing"].as_u64().unwrap_or(0) as u32,
                        fps: s["fps"].as_f64(),
                        ping: s["ping"].as_i64(),
                        player_tokens: tokens,
                        region: None,
                        ip: None,
                        measured_ping_ms: None,
                        is_vip: false,
                        vip_name: None,
                        access_code: None,
                    });
                }
            }
        }

        Ok((
            servers,
            v["nextPageCursor"].as_str().map(String::from),
            v["previousPageCursor"].as_str().map(String::from),
        ))
    }

    /// Fetch a page of public or private servers for a Place ID.
    pub async fn get_servers(
        &self,
        cookie: Option<&str>,
        place_id: i64,
        sort_asc: bool,
        cursor: Option<&str>,
        exclude_full: bool,
        private_servers: bool,
    ) -> Result<ServerPageResponse> {
        let (page_res, details) = tokio::join!(
            self.fetch_servers_page_raw(
                cookie,
                place_id,
                sort_asc,
                cursor,
                exclude_full,
                private_servers
            ),
            self.get_game_details(cookie, place_id)
        );
        let (servers, next_page_cursor, previous_page_cursor) = page_res?;

        let (game_name, game_icon) = match details {
            Ok((n, _, icon)) => (Some(n), icon),
            Err(_) => (None, None),
        };

        Ok(ServerPageResponse {
            place_id,
            game_name,
            game_icon,
            next_page_cursor,
            previous_page_cursor,
            servers,
        })
    }

    /// Pick a random or lowest-population public JobID across up to `page_count` pages.
    pub async fn pick_shuffle_job_id(
        &self,
        cookie: Option<&str>,
        place_id: i64,
        lowest: bool,
        page_count: u32,
    ) -> Result<String> {
        let mut cursor: Option<String> = None;
        let mut candidates: Vec<ServerEntry> = Vec::new();
        for _ in 0..page_count.clamp(1, 8) {
            let (servers, next_cursor, _) = self
                .fetch_servers_page_raw(cookie, place_id, lowest, cursor.as_deref(), true, false)
                .await?;
            candidates.extend(
                servers
                    .into_iter()
                    .filter(|s| s.playing < s.max_players && !s.id.is_empty()),
            );
            cursor = next_cursor;
            if cursor.is_none() || (lowest && !candidates.is_empty()) {
                break;
            }
        }
        if candidates.is_empty() {
            bail!("No available public servers found for Place {place_id}");
        }
        if lowest {
            candidates.sort_by_key(|s| s.playing);
            Ok(candidates[0].id.clone())
        } else {
            use rand::seq::SliceRandom;
            let mut rng = rand::thread_rng();
            Ok(candidates
                .choose(&mut rng)
                .map(|s| s.id.clone())
                .unwrap_or_else(|| candidates[0].id.clone()))
        }
    }

    /// Resolve a Roblox server's IP, geographic region, and live ICMP ping (TTL-cached).
    pub async fn resolve_server_region(
        &self,
        cookie: &str,
        place_id: i64,
        job_id: &str,
    ) -> Result<(Option<String>, String, Option<u32>)> {
        let cache_key = (place_id, job_id.to_string());
        if let Ok(guard) = self.cache.read() {
            if let Some((ts, cached)) = guard.server_regions.get(&cache_key) {
                if ts.elapsed() < SERVER_REGION_TTL {
                    return Ok(cached.clone());
                }
            }
        }

        let resp = self
            .http
            .post("https://gamejoin.roblox.com/v1/join-game-instance")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header(header::USER_AGENT, "Roblox/WinInet")
            .json(&json!({
                "placeId": place_id,
                "gameId": job_id,
                "isTeleport": false
            }))
            .send()
            .await?;

        if !resp.status().is_success() {
            bail!("gamejoin API HTTP {}", resp.status().as_u16());
        }
        let v: Value = resp.json().await?;
        let ip = v["joinScript"]["UdmuxEndpoints"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|e| e["Address"].as_str())
            .or_else(|| v["joinScript"]["MachineAddress"].as_str())
            .map(String::from);

        let Some(ip_str) = ip else {
            let msg = v["message"].as_str().unwrap_or("Unavailable");
            return Ok((None, format!("Unavailable ({msg})"), None));
        };

        let ping_ip = ip_str.clone();
        let ping_task = tokio::task::spawn_blocking(move || crate::win32::icmp_ping_ms(&ping_ip, 500));

        let cached_region = self.cache.read().ok().and_then(|guard| {
            guard
                .ip_regions
                .get(&ip_str)
                .filter(|(ts, _)| ts.elapsed() < IP_REGION_TTL)
                .map(|(_, r)| r.clone())
        });

        let region = if let Some(r) = cached_region {
            r
        } else {
            let geo_resp = self
                .http
                .get(format!(
                    "http://ip-api.com/json/{ip_str}?fields=status,city,countryCode"
                ))
                .send()
                .await;

            let resolved = match geo_resp {
                Ok(r) if r.status().is_success() => {
                    let g: Value = r.json().await.unwrap_or(Value::Null);
                    let city = g["city"].as_str().unwrap_or("");
                    let cc = g["countryCode"].as_str().unwrap_or("");
                    if !city.is_empty() && !cc.is_empty() {
                        format!("{city}, {cc}")
                    } else if !cc.is_empty() {
                        cc.to_string()
                    } else {
                        "Unknown Region".to_string()
                    }
                }
                _ => "Lookup Failed".to_string(),
            };

            if resolved != "Lookup Failed" && resolved != "Unknown Region" {
                if let Ok(mut guard) = self.cache.write() {
                    evict_if_needed(&mut guard.ip_regions, MAX_IP_REGION_CACHE, IP_REGION_TTL);
                    guard
                        .ip_regions
                        .insert(ip_str.clone(), (Instant::now(), resolved.clone()));
                }
            }
            resolved
        };

        let ping = ping_task.await.ok().flatten();
        let out = (Some(ip_str), region, ping);
        if let Ok(mut guard) = self.cache.write() {
            evict_if_needed(
                &mut guard.server_regions,
                MAX_SERVER_REGION_CACHE,
                SERVER_REGION_TTL,
            );
            guard
                .server_regions
                .insert(cache_key, (Instant::now(), out.clone()));
        }
        Ok(out)
    }

    // ---------- Account Utilities ----------

    pub async fn unlock_pin(&self, cookie: &str, pin: &str) -> Result<String> {
        let csrf = self.get_csrf_token(cookie).await?;
        let resp = self
            .http
            .post("https://auth.roblox.com/v1/account/pin/unlock")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", csrf)
            .header(header::REFERER, "https://www.roblox.com/")
            .form(&[("pin", pin)])
            .send()
            .await?;
        if resp.status().is_success() {
            let v: Value = resp.json().await.unwrap_or(Value::Null);
            let secs = v["unlockedUntil"].as_i64().unwrap_or(300);
            Ok(format!("Account PIN unlocked for {secs} seconds"))
        } else {
            let code = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            bail!("Failed to unlock PIN (HTTP {code}): {body}")
        }
    }

    pub async fn set_display_name(
        &self,
        cookie: &str,
        user_id: i64,
        new_display_name: &str,
    ) -> Result<()> {
        let csrf = self.get_csrf_token(cookie).await?;
        let resp = self
            .http
            .patch(format!(
                "https://users.roblox.com/v1/users/{user_id}/display-names"
            ))
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", csrf)
            .json(&json!({ "newDisplayName": new_display_name.trim() }))
            .send()
            .await?;
        if resp.status().is_success() {
            Ok(())
        } else {
            let body = resp.text().await.unwrap_or_default();
            bail!("Display name update rejected: {body}")
        }
    }

    pub async fn set_follow_privacy(&self, cookie: &str, privacy: &str) -> Result<()> {
        let csrf = self.get_csrf_token(cookie).await?;
        let resp = self
            .http
            .post("https://www.roblox.com/account/settings/follow-me-privacy")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", csrf)
            .header(header::REFERER, "https://www.roblox.com/my/account")
            .form(&[("FollowMePrivacy", privacy)])
            .send()
            .await?;
        if resp.status().is_success() {
            Ok(())
        } else {
            bail!("Follow privacy update failed (HTTP {})", resp.status().as_u16())
        }
    }

    pub async fn send_friend_request(&self, cookie: &str, target_username: &str) -> Result<String> {
        let (target_res, csrf_res) = tokio::join!(
            self.resolve_username_to_id(target_username),
            self.get_csrf_token(cookie)
        );
        let (target_id, resolved_name) = target_res?;
        let csrf = csrf_res?;
        let resp = self
            .http
            .post(format!(
                "https://friends.roblox.com/v1/users/{target_id}/request-friendship"
            ))
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", csrf)
            .json(&json!({}))
            .send()
            .await?;
        if resp.status().is_success() {
            Ok(format!("Friend request sent to {resolved_name} ({target_id})"))
        } else {
            let body = resp.text().await.unwrap_or_default();
            bail!("Friend request failed: {body}")
        }
    }

    pub async fn block_or_unblock_user(
        &self,
        cookie: &str,
        target_username: &str,
        unblock: bool,
    ) -> Result<String> {
        let (target_res, csrf_res) = tokio::join!(
            self.resolve_username_to_id(target_username),
            self.get_csrf_token(cookie)
        );
        let (target_id, resolved_name) = target_res?;
        let csrf = csrf_res?;
        let action = if unblock { "unblock" } else { "block" };
        let resp = self
            .http
            .post(format!(
                "https://accountsettings.roblox.com/v1/users/{target_id}/{action}"
            ))
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", csrf)
            .send()
            .await?;
        if resp.status().is_success() {
            Ok(format!(
                "{} {resolved_name} ({target_id})",
                if unblock { "Unblocked" } else { "Blocked" }
            ))
        } else {
            let body = resp.text().await.unwrap_or_default();
            bail!("Failed to {action} user: {body}")
        }
    }

    /// Sign out of all other sessions and return the freshly rotated `.ROBLOSECURITY` cookie if issued.
    pub async fn sign_out_other_sessions(&self, cookie: &str) -> Result<Option<String>> {
        let csrf = self.get_csrf_token(cookie).await?;
        let resp = self
            .http
            .post("https://www.roblox.com/authentication/signoutfromallsessionsandreauthenticate")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", csrf)
            .header(header::REFERER, "https://www.roblox.com/")
            .header(header::CONTENT_LENGTH, "0")
            .send()
            .await?;

        if !resp.status().is_success() {
            bail!(
                "Sign out of other sessions failed (HTTP {})",
                resp.status().as_u16()
            );
        }

        let new_cookie = resp
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|hv| hv.to_str().ok())
            .find_map(|s| {
                s.split(';')
                    .next()
                    .and_then(|kv| kv.strip_prefix(".ROBLOSECURITY="))
                    .map(String::from)
            });
        Ok(new_cookie)
    }

    /// Approve a 6-character Roblox Quick Login code from an existing vault account.
    pub async fn approve_quick_login_code(&self, cookie: &str, code: &str) -> Result<String> {
        let clean = code.trim().to_uppercase();
        if clean.len() != 6 {
            bail!("Quick Login code must be exactly 6 characters");
        }
        let csrf = self.get_csrf_token(cookie).await?;
        let enter_resp = self
            .http
            .post("https://apis.roblox.com/auth-token-service/v1/login/enterCode")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", &csrf)
            .json(&json!({ "code": clean }))
            .send()
            .await?;
        if !enter_resp.status().is_success() {
            let body = enter_resp.text().await.unwrap_or_default();
            bail!("Quick Login code rejected: {body}");
        }
        let info: Value = enter_resp.json().await.unwrap_or(Value::Null);
        let device = info["deviceInfo"].as_str().unwrap_or("Unknown device");
        let loc = info["location"].as_str().unwrap_or("Unknown location");

        let validate_resp = self
            .http
            .post("https://apis.roblox.com/auth-token-service/v1/login/validateCode")
            .header(header::COOKIE, Self::cookie_header(cookie))
            .header("x-csrf-token", &csrf)
            .json(&json!({ "code": clean }))
            .send()
            .await?;
        if !validate_resp.status().is_success() {
            let body = validate_resp.text().await.unwrap_or_default();
            bail!("Quick Login confirmation failed: {body}");
        }
        Ok(format!("Approved Quick Login for {device} ({loc})"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dedup_i64_preserves_order_and_drops_non_positive() {
        assert_eq!(dedup_i64(&[0, -5, 42, 7, 42, 9, 7, 1]), vec![42, 7, 9, 1]);
    }

    #[test]
    fn evict_if_needed_bounds_cache_size() {
        let mut map: HashMap<i64, (Instant, String)> = HashMap::new();
        let now = Instant::now();
        for i in 0..10 {
            map.insert(i, (now, format!("v{i}")));
        }
        evict_if_needed(&mut map, 10, Duration::from_secs(60));
        assert_eq!(map.len(), 5);
    }
}
