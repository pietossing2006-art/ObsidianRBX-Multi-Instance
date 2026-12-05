use crate::crypto::{
    decrypt_legacy_ram_accounts, decrypt_vault, encrypt_vault, inspect_vault_mode,
};
use crate::models::{
    Account, AccountView, AppSettings, FavoriteGame, ImportResult, LaunchSquad, RecentGame,
    VaultMode, VaultPayload, VaultStatus, WindowGeometry,
};
use anyhow::{anyhow, bail, Context, Result};
use chrono::Utc;
use directories::ProjectDirs;
use rand::Rng;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use uuid::Uuid;
use zeroize::Zeroizing;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultPayloadRef<'a> {
    accounts: &'a [Account],
}

static LEGACY_RAM_CACHE: OnceLock<Mutex<Option<(Instant, Option<String>)>>> = OnceLock::new();
const LEGACY_RAM_CACHE_TTL: Duration = Duration::from_secs(30);

fn window_geom_eq(a: &Option<WindowGeometry>, b: &WindowGeometry) -> bool {
    matches!(
        a,
        Some(g) if g.x == b.x && g.y == b.y && g.width == b.width && g.height == b.height
    )
}

fn write_file_atomic(path: &Path, content: &[u8]) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct ProgramLayout {
    pub root_dir: PathBuf,
    pub is_installed_mode: bool,
    pub bin_dir: PathBuf,
    pub native_dir: PathBuf,
    pub vault_dir: PathBuf,
    pub config_dir: PathBuf,
    pub squads_dir: PathBuf,
    pub backups_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub updates_dir: PathBuf,
    pub resources_dir: PathBuf,
    pub themes_dir: PathBuf,
    pub sounds_dir: PathBuf,
    pub profiles_dir: PathBuf,
    pub docs_dir: PathBuf,
    pub diagnostics_dir: PathBuf,
}

fn dir_is_writable(dir: &Path) -> bool {
    let probe = dir.join(".obsidian_write_probe.tmp");
    if fs::write(&probe, b"ok").is_ok() {
        let _ = fs::remove_file(&probe);
        true
    } else {
        false
    }
}

/// Resolve the full installed program directory layout.
/// When running from an installed ObsidianRBX directory (containing `app-manifest.json` or
/// `install.lock`), stores all working folders (`vault/`, `config/`, `squads/`, `backups/`,
/// `logs/`, `cache/`, `updates/`, `resources/`) directly inside the program folder if writable.
pub fn resolve_program_layout() -> Result<ProgramLayout> {
    let mut is_installed_mode = false;
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));

    let root_dir = if let Some(ref ed) = exe_dir {
        let installed_marker =
            ed.join("app-manifest.json").exists() || ed.join("install.lock").exists();
        if installed_marker && dir_is_writable(ed) {
            is_installed_mode = true;
            ed.clone()
        } else if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            if installed_marker {
                is_installed_mode = true;
            }
            PathBuf::from(local).join("ObsidianRBX")
        } else if let Some(proj) = ProjectDirs::from("com", "ObsidianRBX", "ObsidianRBX") {
            proj.data_dir().to_path_buf()
        } else {
            PathBuf::from("ObsidianRBXData")
        }
    } else if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        PathBuf::from(local).join("ObsidianRBX")
    } else {
        PathBuf::from("ObsidianRBXData")
    };

    let layout = ProgramLayout {
        bin_dir: root_dir.join("bin"),
        native_dir: root_dir.join("native"),
        vault_dir: root_dir.join("vault"),
        config_dir: root_dir.join("config"),
        squads_dir: root_dir.join("squads"),
        backups_dir: root_dir.join("backups"),
        logs_dir: root_dir.join("logs"),
        cache_dir: root_dir.join("cache"),
        updates_dir: root_dir.join("updates"),
        resources_dir: root_dir.join("resources"),
        themes_dir: root_dir.join("themes"),
        sounds_dir: root_dir.join("sounds"),
        profiles_dir: root_dir.join("profiles"),
        docs_dir: root_dir.join("docs"),
        diagnostics_dir: root_dir.join("diagnostics"),
        root_dir,
        is_installed_mode,
    };

    for dir in [
        &layout.bin_dir,
        &layout.native_dir,
        &layout.vault_dir,
        &layout.config_dir,
        &layout.squads_dir,
        &layout.backups_dir,
        &layout.logs_dir,
        &layout.cache_dir,
        &layout.updates_dir,
        &layout.resources_dir,
        &layout.themes_dir,
        &layout.sounds_dir,
        &layout.profiles_dir,
        &layout.docs_dir,
        &layout.diagnostics_dir,
    ] {
        fs::create_dir_all(dir)
            .with_context(|| format!("Failed to create ObsidianRBX folder `{}`", dir.display()))?;
    }

    Ok(layout)
}

/// Non-destructively migrate data from legacy v1.0/v1.1 `%AppData%\ObsidianRBX\ObsidianRBX\data`
/// into the new structured `vault/`, `config/`, `squads/`, and `backups/` folders.
fn migrate_legacy_appdata(layout: &ProgramLayout) {
    let Some(proj) = ProjectDirs::from("com", "ObsidianRBX", "ObsidianRBX") else {
        return;
    };
    let legacy = proj.data_dir();
    if !legacy.exists() || legacy == layout.root_dir {
        return;
    }

    let pairs = [
        (legacy.join("vault.orb"), layout.vault_dir.join("vault.orb")),
        (
            legacy.join("settings.json"),
            layout.config_dir.join("settings.json"),
        ),
        (
            legacy.join("favorites.json"),
            layout.squads_dir.join("favorites.json"),
        ),
        (
            legacy.join("recents.json"),
            layout.squads_dir.join("recents.json"),
        ),
        (
            legacy.join("squads.json"),
            layout.squads_dir.join("squads.json"),
        ),
    ];

    for (src, dst) in pairs {
        if src.exists() && !dst.exists() {
            let _ = fs::copy(&src, &dst);
        }
    }

    let legacy_backups = legacy.join("backups");
    if legacy_backups.exists() {
        if let Ok(entries) = fs::read_dir(&legacy_backups) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(name) = p.file_name() {
                        let dst = layout.backups_dir.join(name);
                        if !dst.exists() {
                            let _ = fs::copy(&p, &dst);
                        }
                    }
                }
            }
        }
    }
}

pub struct VaultManager {
    layout: ProgramLayout,
    vault_path: PathBuf,
    settings_path: PathBuf,
    favorites_path: PathBuf,
    recents_path: PathBuf,
    squads_path: PathBuf,
    backups_dir: PathBuf,
    unlocked: bool,
    mode: Option<VaultMode>,
    master_password: Option<Zeroizing<String>>,
    accounts: Vec<Account>,
    settings: AppSettings,
    last_settings_json: Option<String>,
    favorites: Vec<FavoriteGame>,
    recents: Vec<RecentGame>,
    squads: Vec<LaunchSquad>,
}

impl VaultManager {
    pub fn new() -> Result<Self> {
        let layout = resolve_program_layout()?;
        migrate_legacy_appdata(&layout);

        // Ensure persistent anonymous local device identifier exists inside config/
        let device_id_path = layout.config_dir.join("device.id");
        if !device_id_path.exists() {
            let _ = fs::write(&device_id_path, Uuid::new_v4().to_string());
        }

        let vault_path = layout.vault_dir.join("vault.orb");
        let settings_path = layout.config_dir.join("settings.json");
        let favorites_path = layout.squads_dir.join("favorites.json");
        let recents_path = layout.squads_dir.join("recents.json");
        let squads_path = layout.squads_dir.join("squads.json");
        let backups_dir = layout.backups_dir.clone();

        let settings_raw = fs::read_to_string(&settings_path).ok();
        let settings: AppSettings = settings_raw
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();

        let last_settings_json = if !settings_path.exists() {
            if let Ok(json) = serde_json::to_string_pretty(&settings) {
                let _ = fs::write(&settings_path, &json);
                Some(json)
            } else {
                None
            }
        } else {
            serde_json::to_string_pretty(&settings).ok()
        };

        let favorites: Vec<FavoriteGame> = fs::read_to_string(&favorites_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let recents: Vec<RecentGame> = fs::read_to_string(&recents_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let squads: Vec<LaunchSquad> = fs::read_to_string(&squads_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let mut mgr = Self {
            layout,
            vault_path,
            settings_path,
            favorites_path,
            recents_path,
            squads_path,
            backups_dir,
            unlocked: false,
            mode: None,
            master_password: None,
            accounts: Vec::new(),
            settings,
            last_settings_json,
            favorites,
            recents,
            squads,
        };

        // If a DPAPI vault already exists, auto-unlock seamlessly for the current Windows user
        if mgr.vault_path.exists() {
            if let Ok(bytes) = fs::read(&mgr.vault_path) {
                if let Ok(detected_mode) = inspect_vault_mode(&bytes) {
                    mgr.mode = Some(detected_mode.clone());
                    if detected_mode == VaultMode::Dpapi {
                        let _ = mgr.unlock(None);
                    }
                }
            }
        }

        Ok(mgr)
    }

    pub fn data_dir(&self) -> &Path {
        &self.layout.root_dir
    }

    pub fn layout(&self) -> &ProgramLayout {
        &self.layout
    }

    pub fn logs_dir(&self) -> &Path {
        &self.layout.logs_dir
    }

    pub fn updates_dir(&self) -> &Path {
        &self.layout.updates_dir
    }

    pub fn detect_legacy_ram_path() -> Option<String> {
        let cache = LEGACY_RAM_CACHE.get_or_init(|| Mutex::new(None));
        {
            let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((ts, cached)) = guard.as_ref() {
                if ts.elapsed() < LEGACY_RAM_CACHE_TTL {
                    return cached.clone();
                }
            }
        }
        let mut candidates: Vec<PathBuf> = Vec::with_capacity(3);
        if let Some(user_dirs) = directories::UserDirs::new() {
            if let Some(desktop) = user_dirs.desktop_dir() {
                candidates.push(desktop.join("RAM").join("AccountData.json"));
                candidates.push(
                    desktop
                        .join("Roblox Account Manager")
                        .join("AccountData.json"),
                );
            }
        }
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local_app)
                    .join("Roblox Account Manager")
                    .join("AccountData.json"),
            );
        }
        let found = candidates
            .into_iter()
            .find(|c| c.exists())
            .map(|c| c.to_string_lossy().to_string());
        {
            let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some((Instant::now(), found.clone()));
        }
        found
    }

    pub fn is_unlocked(&self) -> bool {
        self.unlocked
    }

    pub fn status(&self) -> VaultStatus {
        let exists = self.vault_path.exists();
        let mode = if self.mode.is_some() {
            self.mode.clone()
        } else if exists {
            fs::read(&self.vault_path)
                .ok()
                .and_then(|b| inspect_vault_mode(&b).ok())
        } else {
            None
        };

        VaultStatus {
            exists,
            unlocked: self.unlocked,
            mode,
            account_count: self.accounts.len(),
            vault_path: self.vault_path.to_string_lossy().to_string(),
            ram_detected_path: Self::detect_legacy_ram_path(),
        }
    }

    pub fn init_vault(&mut self, mode: VaultMode, password: Option<String>) -> Result<VaultStatus> {
        if mode == VaultMode::Password {
            let pw = password.as_deref().unwrap_or("");
            if pw.len() < 4 {
                bail!("Master password must be at least 4 characters long");
            }
        }
        self.mode = Some(mode);
        self.master_password = password.map(Zeroizing::new);
        self.accounts.clear();
        self.unlocked = true;
        self.save_vault()?;
        Ok(self.status())
    }

    pub fn unlock(&mut self, password: Option<String>) -> Result<VaultStatus> {
        if !self.vault_path.exists() {
            bail!("Vault does not exist yet — please initialize it first");
        }
        let bytes = fs::read(&self.vault_path).context("Failed to read ObsidianRBX vault file")?;
        let (mode, plain) = decrypt_vault(&bytes, password.as_deref())?;
        let payload: VaultPayload =
            serde_json::from_slice(&plain).context("Failed to parse decrypted vault JSON")?;

        self.mode = Some(mode.clone());
        self.master_password = if mode == VaultMode::Password {
            password.map(Zeroizing::new)
        } else {
            None
        };
        self.accounts = payload.accounts;
        self.unlocked = true;
        Ok(self.status())
    }

    pub fn lock(&mut self) -> VaultStatus {
        for acc in &mut self.accounts {
            acc.security_token.clear();
        }
        self.accounts.clear();
        self.master_password = None;
        self.unlocked = false;
        self.status()
    }

    pub fn change_encryption(
        &mut self,
        new_mode: VaultMode,
        new_password: Option<String>,
    ) -> Result<VaultStatus> {
        self.ensure_unlocked()?;
        if new_mode == VaultMode::Password {
            let pw = new_password.as_deref().unwrap_or("");
            if pw.len() < 4 {
                bail!("Master password must be at least 4 characters long");
            }
        }
        self.mode = Some(new_mode.clone());
        self.master_password = if new_mode == VaultMode::Password {
            new_password.map(Zeroizing::new)
        } else {
            None
        };
        self.save_vault()?;
        Ok(self.status())
    }

    pub fn ensure_unlocked(&self) -> Result<()> {
        if !self.unlocked {
            bail!("Vault is locked — unlock it first");
        }
        Ok(())
    }

    pub fn save_vault(&self) -> Result<()> {
        self.ensure_unlocked()?;
        let mode = self
            .mode
            .as_ref()
            .ok_or_else(|| anyhow!("Vault mode is not initialized"))?;

        let payload = VaultPayloadRef {
            accounts: &self.accounts,
        };
        let plain = Zeroizing::new(serde_json::to_vec(&payload)?);
        let encrypted = encrypt_vault(
            &plain,
            mode,
            self.master_password.as_ref().map(|z| z.as_str()),
        )?;

        // Keep rolling backup before overwriting existing vault
        if self.vault_path.exists() {
            let stamp = Utc::now().format("%Y%m%d_%H%M%S");
            let backup_file = self.backups_dir.join(format!("vault_{stamp}.orb.bak"));
            let _ = fs::copy(&self.vault_path, &backup_file);
            self.prune_old_backups(12);
        }

        // Atomic write via temp file
        let tmp_path = self.vault_path.with_extension("orb.tmp");
        fs::write(&tmp_path, &encrypted).context("Failed to write temporary vault file")?;
        fs::rename(&tmp_path, &self.vault_path).context("Failed to commit vault file atomically")?;
        Ok(())
    }

    fn prune_old_backups(&self, keep: usize) {
        if let Ok(entries) = fs::read_dir(&self.backups_dir) {
            let mut files: Vec<_> = entries
                .flatten()
                .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
                .collect();
            if files.len() <= keep {
                return;
            }
            let mut with_mtime: Vec<_> = files
                .drain(..)
                .map(|e| {
                    let mtime = e.metadata().and_then(|m| m.modified()).ok();
                    (mtime, e.path())
                })
                .collect();
            with_mtime.sort_by_key(|(mtime, _)| *mtime);
            for (_, old_path) in &with_mtime[..with_mtime.len() - keep] {
                let _ = fs::remove_file(old_path);
            }
        }
    }

    pub fn account_views(&self) -> Result<Vec<AccountView>> {
        self.ensure_unlocked()?;
        Ok(self.accounts.iter().map(AccountView::from).collect())
    }

    pub fn accounts_cloned(&self) -> Result<Vec<Account>> {
        self.ensure_unlocked()?;
        Ok(self.accounts.clone())
    }

    /// Lightweight `Account` projection carrying only process-matching identity fields
    /// (zero cookie or metadata cloning for hot Win32 process/window polling).
    pub fn accounts_for_instance_matching(&self) -> Vec<Account> {
        if !self.unlocked {
            return Vec::new();
        }
        self.accounts
            .iter()
            .map(|a| Account {
                id: a.id.clone(),
                user_id: a.user_id,
                username: a.username.clone(),
                display_name: None,
                alias: String::new(),
                description: String::new(),
                group: String::new(),
                tags: Vec::new(),
                security_token: String::new(),
                browser_tracker_id: a.browser_tracker_id.clone(),
                valid: a.valid,
                robux: None,
                avatar_url: None,
                region: None,
                last_use: None,
                created_at: String::new(),
                fields: BTreeMap::new(),
                max_fps: None,
                window_rect: None,
                presence: None,
            })
            .collect()
    }

    /// Extract `(account_id, security_token)` pairs for health checks without cloning full `Account` records.
    pub fn account_auth_targets(
        &self,
        account_ids: Option<&[String]>,
    ) -> Result<Vec<(String, String)>> {
        self.ensure_unlocked()?;
        let iter = self.accounts.iter().filter(|a| match account_ids {
            Some(ids) if !ids.is_empty() => ids.iter().any(|id| id == &a.id),
            _ => true,
        });
        Ok(iter
            .map(|a| (a.id.clone(), a.security_token.clone()))
            .collect())
    }

    /// Extract `(account_id, user_id, needs_avatar)` tuples + optional valid cookie for presence/avatar batching.
    pub fn account_presence_targets(&self) -> Result<(Vec<(String, i64, bool)>, Option<String>)> {
        self.ensure_unlocked()?;
        let targets = self
            .accounts
            .iter()
            .map(|a| (a.id.clone(), a.user_id, a.avatar_url.is_none()))
            .collect();
        let cookie = self.get_any_valid_cookie();
        Ok((targets, cookie))
    }

    pub fn get_any_valid_cookie(&self) -> Option<String> {
        if !self.unlocked {
            return None;
        }
        self.accounts
            .iter()
            .find(|a| a.valid && !a.security_token.is_empty())
            .or_else(|| self.accounts.first())
            .filter(|a| !a.security_token.is_empty())
            .map(|a| a.security_token.clone())
    }

    pub fn get_account(&self, id: &str) -> Result<Account> {
        self.ensure_unlocked()?;
        self.accounts
            .iter()
            .find(|a| a.id == id || a.username.eq_ignore_ascii_case(id) || a.user_id.to_string() == id)
            .cloned()
            .ok_or_else(|| anyhow!("Account `{id}` not found"))
    }

    pub fn get_any_valid_account(&self) -> Option<Account> {
        if !self.unlocked {
            return None;
        }
        self.accounts
            .iter()
            .find(|a| a.valid && !a.security_token.is_empty())
            .or_else(|| self.accounts.first())
            .cloned()
    }

    pub fn upsert_account_in_memory(&mut self, mut account: Account) -> Result<AccountView> {
        self.ensure_unlocked()?;
        if account.browser_tracker_id.is_empty() {
            account.browser_tracker_id = generate_browser_tracker_id();
        }
        if account.created_at.is_empty() {
            account.created_at = Utc::now().to_rfc3339();
        }

        if let Some(existing) = self
            .accounts
            .iter_mut()
            .find(|a| (account.user_id > 0 && a.user_id == account.user_id) || a.id == account.id)
        {
            existing.username = account.username;
            if account.display_name.is_some() {
                existing.display_name = account.display_name;
            }
            if !account.security_token.is_empty() {
                existing.security_token = account.security_token;
            }
            existing.valid = account.valid;
            if account.robux.is_some() {
                existing.robux = account.robux;
            }
            if account.avatar_url.is_some() {
                existing.avatar_url = account.avatar_url;
            }
            if account.region.is_some() {
                existing.region = account.region;
            }
            if !account.alias.is_empty() {
                existing.alias = account.alias;
            }
            if !account.description.is_empty() {
                existing.description = account.description;
            }
            return Ok(AccountView::from(&*existing));
        }

        if account.id.is_empty() {
            account.id = Uuid::new_v4().to_string();
        }
        let view = AccountView::from(&account);
        self.accounts.push(account);
        Ok(view)
    }

    pub fn upsert_account(&mut self, account: Account) -> Result<AccountView> {
        let view = self.upsert_account_in_memory(account)?;
        self.save_vault()?;
        Ok(view)
    }

    pub fn update_account_metadata(
        &mut self,
        id: &str,
        alias: Option<String>,
        description: Option<String>,
        group: Option<String>,
        tags: Option<Vec<String>>,
        max_fps: Option<Option<u32>>,
        fields: Option<std::collections::BTreeMap<String, String>>,
    ) -> Result<AccountView> {
        self.ensure_unlocked()?;
        let acc = self
            .accounts
            .iter_mut()
            .find(|a| a.id == id)
            .ok_or_else(|| anyhow!("Account not found"))?;
        let mut changed = false;
        if let Some(v) = alias {
            if acc.alias != v {
                acc.alias = v;
                changed = true;
            }
        }
        if let Some(v) = description {
            if acc.description != v {
                acc.description = v;
                changed = true;
            }
        }
        if let Some(v) = group {
            let normalized = if v.trim().is_empty() {
                "Default".to_string()
            } else {
                v.trim().to_string()
            };
            if acc.group != normalized {
                acc.group = normalized;
                changed = true;
            }
        }
        if let Some(v) = tags {
            if acc.tags != v {
                acc.tags = v;
                changed = true;
            }
        }
        if let Some(v) = max_fps {
            if acc.max_fps != v {
                acc.max_fps = v;
                changed = true;
            }
        }
        if let Some(v) = fields {
            if acc.fields != v {
                acc.fields = v;
                changed = true;
            }
        }
        let view = AccountView::from(&*acc);
        if changed {
            self.save_vault()?;
        }
        Ok(view)
    }

    /// Update runtime fields in memory and return `true` if any persisted field changed.
    /// Callers batching multiple updates should call `save_vault()` once at the end when dirty.
    pub fn update_account_runtime_in_memory(
        &mut self,
        id: &str,
        valid: Option<bool>,
        robux: Option<i64>,
        avatar_url: Option<String>,
        display_name: Option<String>,
        last_use: Option<String>,
        presence: Option<crate::models::UserPresence>,
        new_cookie: Option<String>,
        window_rect: Option<WindowGeometry>,
    ) -> bool {
        if !self.unlocked {
            return false;
        }
        let mut persist = false;
        if let Some(acc) = self.accounts.iter_mut().find(|a| a.id == id) {
            if let Some(v) = valid {
                if acc.valid != v {
                    acc.valid = v;
                    persist = true;
                }
            }
            if let Some(v) = robux {
                if acc.robux != Some(v) {
                    acc.robux = Some(v);
                    persist = true;
                }
            }
            if let Some(v) = avatar_url {
                if acc.avatar_url.as_deref() != Some(v.as_str()) {
                    acc.avatar_url = Some(v);
                    persist = true;
                }
            }
            if let Some(v) = display_name {
                if acc.display_name.as_deref() != Some(v.as_str()) {
                    acc.display_name = Some(v);
                    persist = true;
                }
            }
            if let Some(v) = last_use {
                if acc.last_use.as_deref() != Some(v.as_str()) {
                    acc.last_use = Some(v);
                    persist = true;
                }
            }
            if let Some(p) = presence {
                acc.presence = Some(p);
            }
            if let Some(c) = new_cookie {
                if acc.security_token != c {
                    acc.security_token = c;
                    persist = true;
                }
            }
            if let Some(r) = window_rect {
                if !window_geom_eq(&acc.window_rect, &r) {
                    acc.window_rect = Some(r);
                    persist = true;
                }
            }
        }
        persist
    }

    pub fn update_account_runtime(
        &mut self,
        id: &str,
        valid: Option<bool>,
        robux: Option<i64>,
        avatar_url: Option<String>,
        display_name: Option<String>,
        last_use: Option<String>,
        presence: Option<crate::models::UserPresence>,
        new_cookie: Option<String>,
        window_rect: Option<WindowGeometry>,
    ) -> Result<()> {
        let persist = self.update_account_runtime_in_memory(
            id,
            valid,
            robux,
            avatar_url,
            display_name,
            last_use,
            presence,
            new_cookie,
            window_rect,
        );
        if persist {
            self.save_vault()?;
        }
        Ok(())
    }

    pub fn remove_accounts(&mut self, ids: &[String]) -> Result<usize> {
        self.ensure_unlocked()?;
        let before = self.accounts.len();
        self.accounts.retain(|a| !ids.contains(&a.id));
        let removed = before - self.accounts.len();
        if removed > 0 {
            self.save_vault()?;
        }
        Ok(removed)
    }

    pub fn import_legacy_ram(
        &mut self,
        path: &str,
        password: Option<&str>,
    ) -> Result<ImportResult> {
        self.ensure_unlocked()?;
        let bytes = fs::read(path).with_context(|| format!("Failed to read `{path}`"))?;
        let (source_format, legacy_list) = decrypt_legacy_ram_accounts(&bytes, password)?;

        let mut imported = 0usize;
        let mut updated = 0usize;
        let mut skipped = 0usize;

        for leg in legacy_list {
            if leg.security_token.trim().is_empty() && leg.username.trim().is_empty() {
                skipped += 1;
                continue;
            }
            let fields = leg.fields.unwrap_or_default();
            let max_fps = fields
                .get("MaxFPS")
                .and_then(|v| v.parse::<u32>().ok());
            let window_rect = match (
                fields.get("Window_Position_X").and_then(|v| v.parse::<i32>().ok()),
                fields.get("Window_Position_Y").and_then(|v| v.parse::<i32>().ok()),
                fields.get("Window_Width").and_then(|v| v.parse::<i32>().ok()),
                fields.get("Window_Height").and_then(|v| v.parse::<i32>().ok()),
            ) {
                (Some(x), Some(y), Some(width), Some(height)) if width > 50 && height > 50 => {
                    Some(WindowGeometry {
                        x,
                        y,
                        width,
                        height,
                    })
                }
                _ => None,
            };

            let tracker = leg
                .browser_tracker_id
                .filter(|s| !s.is_empty())
                .unwrap_or_else(generate_browser_tracker_id);

            if let Some(existing) = self.accounts.iter_mut().find(|a| {
                (leg.user_id > 0 && a.user_id == leg.user_id)
                    || (!leg.username.is_empty() && a.username.eq_ignore_ascii_case(&leg.username))
            }) {
                if !leg.security_token.is_empty() {
                    existing.security_token = leg.security_token;
                }
                if let Some(alias) = leg.alias.filter(|s| !s.is_empty()) {
                    existing.alias = alias;
                }
                if let Some(desc) = leg.description.filter(|s| !s.is_empty()) {
                    existing.description = desc;
                }
                if let Some(grp) = leg.group.filter(|s| !s.is_empty()) {
                    existing.group = grp;
                }
                if max_fps.is_some() {
                    existing.max_fps = max_fps;
                }
                if window_rect.is_some() {
                    existing.window_rect = window_rect;
                }
                for (k, v) in fields {
                    existing.fields.entry(k).or_insert(v);
                }
                updated += 1;
            } else {
                self.accounts.push(Account {
                    id: Uuid::new_v4().to_string(),
                    user_id: leg.user_id,
                    username: leg.username,
                    display_name: None,
                    alias: leg.alias.unwrap_or_default(),
                    description: leg.description.unwrap_or_default(),
                    group: leg.group.filter(|s| !s.is_empty()).unwrap_or_else(|| "Default".to_string()),
                    tags: vec!["RAM Import".to_string()],
                    security_token: leg.security_token,
                    browser_tracker_id: tracker,
                    valid: leg.valid,
                    robux: None,
                    avatar_url: None,
                    region: leg.region,
                    last_use: leg.last_use,
                    created_at: Utc::now().to_rfc3339(),
                    fields,
                    max_fps,
                    window_rect,
                    presence: None,
                });
                imported += 1;
            }
        }

        self.save_vault()?;
        Ok(ImportResult {
            imported,
            updated,
            skipped,
            source_format,
        })
    }

    pub fn settings(&self) -> AppSettings {
        self.settings.clone()
    }

    pub fn settings_ref(&self) -> &AppSettings {
        &self.settings
    }

    pub fn save_settings(&mut self, settings: AppSettings) -> Result<AppSettings> {
        let json = serde_json::to_string_pretty(&settings)?;
        if self.last_settings_json.as_deref() == Some(json.as_str()) && self.settings_path.exists()
        {
            self.settings = settings.clone();
            return Ok(settings);
        }
        self.settings = settings.clone();
        if self.settings_path.exists() {
            let bak = self.settings_path.with_extension("json.bak");
            let _ = fs::copy(&self.settings_path, &bak);
        }
        write_file_atomic(&self.settings_path, json.as_bytes())?;
        self.last_settings_json = Some(json);
        Ok(settings)
    }

    pub fn favorites(&self) -> Vec<FavoriteGame> {
        self.favorites.clone()
    }

    pub fn upsert_favorite(&mut self, fav: FavoriteGame) -> Result<Vec<FavoriteGame>> {
        if let Some(existing) = self.favorites.iter_mut().find(|f| f.place_id == fav.place_id) {
            *existing = fav;
        } else {
            self.favorites.insert(0, fav);
        }
        let json = serde_json::to_string_pretty(&self.favorites)?;
        write_file_atomic(&self.favorites_path, json.as_bytes())?;
        Ok(self.favorites.clone())
    }

    pub fn remove_favorite(&mut self, place_id: i64) -> Result<Vec<FavoriteGame>> {
        let before = self.favorites.len();
        self.favorites.retain(|f| f.place_id != place_id);
        if self.favorites.len() != before {
            let json = serde_json::to_string_pretty(&self.favorites)?;
            write_file_atomic(&self.favorites_path, json.as_bytes())?;
        }
        Ok(self.favorites.clone())
    }

    pub fn recents(&self) -> Vec<RecentGame> {
        self.recents.clone()
    }

    pub fn record_recent(&mut self, game: RecentGame) -> Result<Vec<RecentGame>> {
        self.recents.retain(|r| r.place_id != game.place_id);
        self.recents.insert(0, game);
        if self.recents.len() > 16 {
            self.recents.truncate(16);
        }
        let json = serde_json::to_string_pretty(&self.recents)?;
        write_file_atomic(&self.recents_path, json.as_bytes())?;
        Ok(self.recents.clone())
    }

    pub fn squads(&self) -> Vec<LaunchSquad> {
        self.squads.clone()
    }

    pub fn get_squad(&self, id: &str) -> Result<LaunchSquad> {
        self.squads
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| anyhow!("Squad `{id}` not found"))
    }

    pub fn upsert_squad(&mut self, mut squad: LaunchSquad) -> Result<Vec<LaunchSquad>> {
        if squad.id.trim().is_empty() {
            squad.id = Uuid::new_v4().to_string();
        }
        if let Some(existing) = self.squads.iter_mut().find(|s| s.id == squad.id) {
            *existing = squad;
        } else {
            self.squads.insert(0, squad);
        }
        let json = serde_json::to_string_pretty(&self.squads)?;
        write_file_atomic(&self.squads_path, json.as_bytes())?;
        Ok(self.squads.clone())
    }

    pub fn remove_squad(&mut self, id: &str) -> Result<Vec<LaunchSquad>> {
        let before = self.squads.len();
        self.squads.retain(|s| s.id != id);
        if self.squads.len() != before {
            let json = serde_json::to_string_pretty(&self.squads)?;
            write_file_atomic(&self.squads_path, json.as_bytes())?;
        }
        Ok(self.squads.clone())
    }

    pub fn touch_squad_launched(&mut self, id: &str) -> Result<Vec<LaunchSquad>> {
        if let Some(s) = self.squads.iter_mut().find(|s| s.id == id) {
            s.last_launched = Some(Utc::now().to_rfc3339());
            let json = serde_json::to_string_pretty(&self.squads)?;
            write_file_atomic(&self.squads_path, json.as_bytes())?;
        }
        Ok(self.squads.clone())
    }
}

pub fn generate_browser_tracker_id() -> String {
    let mut rng = rand::thread_rng();
    let a: u32 = rng.gen_range(100_000..175_000);
    let b: u32 = rng.gen_range(100_000..900_000);
    format!("{a}{b}")
}
