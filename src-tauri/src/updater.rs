use crate::models::{UpdateCheckResult, UpdateProgressEvent};
use anyhow::{anyhow, bail, Context, Result};
use reqwest::{header, Client};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const GITHUB_REPO: &str = "pietossing2006-art/ObsidianRBX-Multi-Instance";
const ALLOWED_RELEASE_PREFIX: &str =
    "https://github.com/pietossing2006-art/ObsidianRBX-Multi-Instance/releases/download/";

/// Remove leftover `.old` executable left behind by a previous atomic portable self-update.
pub fn cleanup_previous_update_artifacts() {
    if let Ok(exe) = std::env::current_exe() {
        let old = old_exe_path(&exe);
        if old.exists() {
            let _ = fs::remove_file(&old);
        }
    }
}

fn old_exe_path(exe: &Path) -> PathBuf {
    let mut os = exe.as_os_str().to_os_string();
    os.push(".old");
    PathBuf::from(os)
}

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    is_stable: bool, // true > false so 1.0.0 > 1.0.0-beta.1
    pre: String,
}

fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, pre_opt) = match trimmed.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (trimmed, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some(SemVer {
        major,
        minor,
        patch,
        is_stable: pre_opt.is_none(),
        pre: pre_opt.unwrap_or("").to_string(),
    })
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => candidate.trim() != current.trim() && !candidate.trim().is_empty(),
    }
}

fn build_http_client() -> Result<Client> {
    Client::builder()
        .user_agent(format!("ObsidianRBX-Updater/{CURRENT_VERSION}"))
        .timeout(Duration::from_secs(30))
        .build()
        .context("Failed to create GitHub updater HTTP client")
}

/// Check official GitHub Releases (`pietossing2006-art/ObsidianRBX-Multi-Instance`) for newer versions.
pub async fn check_github_updates(include_prerelease: bool) -> Result<UpdateCheckResult> {
    let http = build_http_client()?;
    let api_url = if include_prerelease {
        format!("https://api.github.com/repos/{GITHUB_REPO}/releases?per_page=5")
    } else {
        format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest")
    };

    let resp = http
        .get(&api_url)
        .header(header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .context("Failed to reach GitHub Releases API")?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateCheckResult {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: Some(CURRENT_VERSION.to_string()),
            update_available: false,
            status: "up_to_date".to_string(),
            release_name: None,
            release_notes: None,
            published_at: None,
            download_url: None,
            asset_name: None,
            asset_kind: None,
            asset_size: None,
            expected_sha256: None,
            release_page_url: Some(format!("https://github.com/{GITHUB_REPO}/releases")),
            message: Some(format!(
                "No GitHub releases published yet (current: v{CURRENT_VERSION})."
            )),
        });
    }

    if !resp.status().is_success() {
        bail!("GitHub Releases API returned HTTP {}", resp.status().as_u16());
    }

    let raw_json: Value = resp.json().await?;
    let release = if include_prerelease {
        raw_json
            .as_array()
            .and_then(|arr| arr.iter().find(|r| !r["draft"].as_bool().unwrap_or(false)))
            .cloned()
            .ok_or_else(|| anyhow!("No published GitHub releases found"))?
    } else {
        raw_json
    };

    let tag = release["tag_name"]
        .as_str()
        .ok_or_else(|| anyhow!("GitHub release missing tag_name"))?
        .to_string();
    let latest_clean = tag.trim_start_matches(['v', 'V']).to_string();
    let newer = is_newer_version(CURRENT_VERSION, &tag);

    let assets = release["assets"].as_array().cloned().unwrap_or_default();

    // Prefer ObsidianRBX-Setup.exe, fallback to standalone ObsidianRBX.exe / *.exe
    let chosen_asset = assets
        .iter()
        .find(|a| {
            let n = a["name"].as_str().unwrap_or("").to_lowercase();
            n.contains("setup") && n.ends_with(".exe")
        })
        .or_else(|| {
            assets.iter().find(|a| {
                let n = a["name"].as_str().unwrap_or("").to_lowercase();
                n.ends_with(".exe")
            })
        });

    let asset_name = chosen_asset.and_then(|a| a["name"].as_str().map(String::from));
    let download_url =
        chosen_asset.and_then(|a| a["browser_download_url"].as_str().map(String::from));
    let asset_size = chosen_asset.and_then(|a| a["size"].as_u64());
    let asset_kind = asset_name.as_deref().map(|n| {
        if n.to_lowercase().contains("setup") {
            "installer".to_string()
        } else {
            "portable".to_string()
        }
    });

    // Prefer GitHub's native asset `digest` ("sha256:<64 hex>"), fallback to SHA256SUMS.txt / <asset>.sha256
    let mut expected_sha256: Option<String> = chosen_asset
        .and_then(|a| a["digest"].as_str())
        .and_then(|d| d.strip_prefix("sha256:"))
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()));

    if expected_sha256.is_none() {
        if let Some(target_name) = asset_name.as_deref() {
            let checksum_asset = assets.iter().find(|a| {
                let n = a["name"].as_str().unwrap_or("").to_lowercase();
                n == format!("{}.sha256", target_name.to_lowercase())
                    || n == "sha256sums.txt"
                    || n == "checksums.txt"
            });
            if let Some(cs_url) =
                checksum_asset.and_then(|a| a["browser_download_url"].as_str())
            {
                if let Ok(cs_resp) = http.get(cs_url).send().await {
                    if let Ok(text) = cs_resp.text().await {
                        expected_sha256 = extract_sha256_for_asset(&text, target_name);
                    }
                }
            }
        }
    }

    Ok(UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: Some(latest_clean.clone()),
        update_available: newer,
        status: if newer {
            "update_available".to_string()
        } else {
            "up_to_date".to_string()
        },
        release_name: release["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from)
            .or_else(|| Some(format!("ObsidianRBX {tag}"))),
        release_notes: release["body"].as_str().map(String::from),
        published_at: release["published_at"].as_str().map(String::from),
        download_url,
        asset_name,
        asset_kind,
        asset_size,
        expected_sha256,
        release_page_url: release["html_url"].as_str().map(String::from),
        message: if newer {
            Some(format!("GitHub release v{latest_clean} is available."))
        } else {
            Some(format!("Up to date with GitHub (v{CURRENT_VERSION})."))
        },
    })
}

fn extract_sha256_for_asset(checksum_text: &str, asset_name: &str) -> Option<String> {
    let target_lower = asset_name.to_lowercase();
    for line in checksum_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.is_empty() {
            continue;
        }
        let candidate = parts[0].to_lowercase();
        let is_hex64 = candidate.len() == 64 && candidate.chars().all(|c| c.is_ascii_hexdigit());
        if !is_hex64 {
            continue;
        }
        if parts.len() == 1 || trimmed.to_lowercase().contains(&target_lower) {
            return Some(candidate);
        }
    }
    None
}

fn emit_update_progress(
    app: &AppHandle,
    phase: &str,
    percent: u8,
    downloaded_bytes: u64,
    total_bytes: u64,
    message: &str,
) {
    let _ = app.emit(
        "updater://progress",
        UpdateProgressEvent {
            phase: phase.to_string(),
            percent,
            downloaded_bytes,
            total_bytes,
            message: message.to_string(),
        },
    );
}

/// Stream-download an official GitHub Release asset, verify SHA-256, and apply via installer or atomic swap.
pub async fn download_and_apply_github_update(
    app: &AppHandle,
    download_url: &str,
    asset_name: Option<&str>,
    asset_kind: &str,
    expected_sha256: Option<&str>,
) -> Result<String> {
    if !download_url.starts_with(ALLOWED_RELEASE_PREFIX) {
        bail!(
            "Refusing download URL outside official GitHub Releases ({GITHUB_REPO}): `{download_url}`"
        );
    }

    let http = Client::builder()
        .user_agent(format!("ObsidianRBX-Updater/{CURRENT_VERSION}"))
        .timeout(Duration::from_secs(300))
        .build()?;

    emit_update_progress(
        app,
        "downloading",
        2,
        0,
        0,
        "Connecting to GitHub Releases...",
    );

    let mut resp = http
        .get(download_url)
        .send()
        .await
        .context("Failed to start GitHub release download")?;
    if !resp.status().is_success() {
        bail!("GitHub download failed (HTTP {})", resp.status().as_u16());
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let temp_dir = std::env::temp_dir().join("ObsidianRBX-Update");
    fs::create_dir_all(&temp_dir)?;
    let filename = asset_name
        .filter(|n| !n.is_empty())
        .unwrap_or(if asset_kind == "installer" {
            "ObsidianRBX-Setup.exe"
        } else {
            "ObsidianRBX-update.exe"
        });
    let dest_path = temp_dir.join(filename);
    let mut file = File::create(&dest_path).context("Failed to create temp update file")?;

    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_pct = 0u8;

    while let Some(chunk) = resp.chunk().await.context("Download interrupted")? {
        file.write_all(&chunk)?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;
        let pct = if total_bytes > 0 {
            ((downloaded * 90) / total_bytes).min(90) as u8
        } else {
            50
        };
        if pct != last_pct {
            last_pct = pct;
            emit_update_progress(
                app,
                "downloading",
                pct,
                downloaded,
                total_bytes,
                &format!(
                    "Downloading {:.2} MB{}...",
                    downloaded as f64 / 1_048_576.0,
                    if total_bytes > 0 {
                        format!(" / {:.2} MB", total_bytes as f64 / 1_048_576.0)
                    } else {
                        String::new()
                    }
                ),
            );
        }
    }
    file.flush()?;
    drop(file);

    let actual_sha = hex::encode(hasher.finalize());
    emit_update_progress(
        app,
        "verifying",
        94,
        downloaded,
        total_bytes,
        &format!("Verifying SHA-256 ({})...", &actual_sha[..12]),
    );

    if let Some(expected) = expected_sha256.filter(|s| !s.is_empty()) {
        if actual_sha != expected.to_lowercase() {
            let _ = fs::remove_file(&dest_path);
            bail!(
                "SHA-256 mismatch! Expected {}, got {}. Aborted update.",
                expected,
                actual_sha
            );
        }
    }

    apply_verified_binary(app, &dest_path, asset_kind)
}

fn apply_verified_binary(app: &AppHandle, binary_path: &Path, kind: &str) -> Result<String> {
    if !binary_path.exists() {
        bail!("Update package not found at `{}`", binary_path.display());
    }

    emit_update_progress(app, "applying", 98, 0, 0, "Applying verified GitHub update...");

    let is_installer = kind == "installer"
        || binary_path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.to_lowercase().contains("setup"))
            .unwrap_or(false);

    if is_installer {
        Command::new(binary_path)
            .spawn()
            .context("Failed to launch ObsidianRBX-Setup.exe")?;
        emit_update_progress(
            app,
            "restarting",
            100,
            0,
            0,
            "Installer launched - closing ObsidianRBX...",
        );
        app.exit(0);
        return Ok("Launched installer update".to_string());
    }

    let current_exe = std::env::current_exe().context("Cannot locate current executable")?;
    let backup_exe = old_exe_path(&current_exe);
    if backup_exe.exists() {
        let _ = fs::remove_file(&backup_exe);
    }

    fs::rename(&current_exe, &backup_exe)
        .context("Failed to stage current executable for atomic swap")?;

    if let Err(copy_err) = fs::copy(binary_path, &current_exe) {
        let _ = fs::rename(&backup_exe, &current_exe);
        bail!("Failed to copy updated binary (rolled back cleanly): {copy_err}");
    }

    let _ = fs::remove_file(binary_path);
    Command::new(&current_exe)
        .spawn()
        .context("Updated binary written, but failed to relaunch automatically")?;

    emit_update_progress(app, "restarting", 100, 0, 0, "Relaunching updated ObsidianRBX...");
    app.exit(0);
    Ok("Applied portable update and relaunched".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_works() {
        assert!(is_newer_version("1.0.0", "v1.0.1"));
        assert!(is_newer_version("1.0.0", "1.2.0"));
        assert!(is_newer_version("1.9.9", "v2.0.0"));
        assert!(is_newer_version("1.0.0-beta.1", "1.0.0"));
        assert!(!is_newer_version("1.0.0", "v1.0.0"));
        assert!(!is_newer_version("1.2.0", "v1.1.9"));
        assert!(!is_newer_version("1.0.0", "1.0.0-rc.1"));
    }

    #[test]
    fn extracts_sha256_from_sums_file() {
        let hash = "a".repeat(64);
        let sums = format!(
            "{}  other-file.zip\n{}  ObsidianRBX-Setup.exe\n",
            "b".repeat(64),
            hash
        );
        assert_eq!(
            extract_sha256_for_asset(&sums, "ObsidianRBX-Setup.exe"),
            Some(hash)
        );
    }

    #[test]
    fn enforces_official_github_release_url_prefix() {
        assert!(ALLOWED_RELEASE_PREFIX.starts_with("https://github.com/pietossing2006-art/ObsidianRBX-Multi-Instance/releases/download/"));
    }
}
